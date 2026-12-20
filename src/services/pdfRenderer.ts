// Polyfill ES2025 Promise.try for pdfjs-dist v6 compatibility across browsers & runtimes
if (typeof (Promise as unknown as { try?: unknown }).try !== 'function') {
  (Promise as unknown as { try: <T>(fn: () => T | PromiseLike<T>, ...args: unknown[]) => Promise<T> }).try =
    function <T>(fn: (...a: unknown[]) => T | PromiseLike<T>, ...args: unknown[]): Promise<T> {
      return new Promise<T>((resolve) => resolve(fn(...args)));
    };
}

import * as pdfjsLib from 'pdfjs-dist/legacy/build/pdf.mjs';
import { PDFDocument } from 'pdf-lib';
import type { PDFDocumentProxy } from 'pdfjs-dist';
import type { PageDescriptor } from '../types/pdf';
import { getEffectivePageRotation, normalizePageRotation } from '../utils/coordinateConverter';

let workerConfigured = false;

export async function ensurePdfJsWorker(): Promise<void> {
  if (workerConfigured) return;
  if (typeof window !== 'undefined') {
    try {
      const workerUrl = new URL(
        'pdfjs-dist/legacy/build/pdf.worker.min.mjs',
        import.meta.url
      ).toString();
      pdfjsLib.GlobalWorkerOptions.workerSrc = workerUrl;
      workerConfigured = true;
    } catch {
      workerConfigured = true;
    }
  }
}

export class PDFOpenError extends Error {
  code: 'PASSWORD_REQUIRED' | 'INVALID_PDF' | 'EMPTY_FILE' | 'LOAD_FAILED';
  constructor(
    code: 'PASSWORD_REQUIRED' | 'INVALID_PDF' | 'EMPTY_FILE' | 'LOAD_FAILED',
    message: string
  ) {
    super(message);
    this.name = 'PDFOpenError';
    this.code = code;
  }
}

const pdfProxyCache = new Map<
  string,
  { doc: PDFDocumentProxy; destroy: () => Promise<void> }
>();
const activeRenderTasks = new WeakMap<HTMLCanvasElement, { cancel: () => void }>();

export async function getOrLoadPdfProxy(
  sourceId: string,
  bytes: Uint8Array,
  onProgress?: (percent: number) => void
): Promise<PDFDocumentProxy> {
  const existing = pdfProxyCache.get(sourceId);
  if (existing) {
    onProgress?.(100);
    return existing.doc;
  }

  await ensurePdfJsWorker();

  if (!bytes || bytes.byteLength < 8) {
    throw new PDFOpenError('EMPTY_FILE', 'The selected PDF file is empty or unreadable.');
  }

  // Always pass a copy of bytes so PDF.js worker transfer never detaches our master Uint8Array!
  const clonedData = bytes.slice();
  const loadingTask = pdfjsLib.getDocument({
    data: clonedData,
  });

  if (onProgress) {
    loadingTask.onProgress = (progressData: { loaded: number; total: number }) => {
      if (progressData.total > 0) {
        const pct = Math.min(98, Math.round((progressData.loaded / progressData.total) * 100));
        onProgress(pct);
      }
    };
  }

  try {
    const doc = await loadingTask.promise;
    pdfProxyCache.set(sourceId, {
      doc,
      destroy: async () => {
        if (typeof loadingTask.destroy === 'function') {
          await loadingTask.destroy();
        } else if (typeof (doc as unknown as { cleanup?: () => Promise<void> }).cleanup === 'function') {
          await (doc as unknown as { cleanup: () => Promise<void> }).cleanup();
        }
      },
    });
    onProgress?.(100);
    return doc;
  } catch (err: unknown) {
    const anyErr = err as { name?: string; message?: string };
    if (anyErr?.name === 'PasswordException' || anyErr?.message?.toLowerCase().includes('password')) {
      throw new PDFOpenError(
        'PASSWORD_REQUIRED',
        'This PDF is password-protected. Please unlock the document before editing in ProPDF Studio.'
      );
    }
    if (anyErr?.name === 'InvalidPDFException' || anyErr?.message?.toLowerCase().includes('invalid pdf')) {
      throw new PDFOpenError(
        'INVALID_PDF',
        'Invalid or corrupted PDF file. Please verify the file is a valid .pdf document.'
      );
    }
    throw new PDFOpenError(
      'LOAD_FAILED',
      anyErr?.message || 'Failed to read PDF document. The file may be damaged.'
    );
  }
}

export async function clearPdfProxyCache(): Promise<void> {
  const entries = Array.from(pdfProxyCache.values());
  pdfProxyCache.clear();
  await Promise.allSettled(entries.map((entry) => entry.destroy()));
}

/**
 * Inspects a PDF byte buffer using both pdf-lib (for accurate MediaBox & raw dimensions)
 * and PDF.js, returning initial PageDescriptors for all pages.
 */
export async function inspectPdfPages(
  sourceId: string,
  bytes: Uint8Array,
  onProgress?: (percent: number) => void
): Promise<{ pdfProxy: PDFDocumentProxy; pages: PageDescriptor[] }> {
  const pdfProxy = await getOrLoadPdfProxy(sourceId, bytes, onProgress);

  let pdfLibDoc: PDFDocument | null = null;
  try {
    pdfLibDoc = await PDFDocument.load(bytes, { ignoreEncryption: false });
  } catch (err: unknown) {
    const msg = (err as { message?: string })?.message || '';
    if (msg.toLowerCase().includes('encrypted')) {
      throw new PDFOpenError(
        'PASSWORD_REQUIRED',
        'This PDF uses encryption restrictions or password protection and cannot be modified directly.'
      );
    }
  }

  const pages: PageDescriptor[] = [];
  for (let i = 0; i < pdfProxy.numPages; i++) {
    const jsPage = await pdfProxy.getPage(i + 1);
    const unrotatedViewport = jsPage.getViewport({ scale: 1, rotation: 0 });

    let rawWidth = unrotatedViewport.width;
    let rawHeight = unrotatedViewport.height;
    let originalRotation = normalizePageRotation(jsPage.rotate || 0);
    let mediaBoxX = 0;
    let mediaBoxY = 0;

    if (pdfLibDoc && i < pdfLibDoc.getPageCount()) {
      const libPage = pdfLibDoc.getPage(i);
      const mb = libPage.getMediaBox();
      rawWidth = mb.width;
      rawHeight = mb.height;
      mediaBoxX = mb.x;
      mediaBoxY = mb.y;
      originalRotation = normalizePageRotation(libPage.getRotation().angle);
    }

    pages.push({
      id: `page_${sourceId}_${i}_${Math.random().toString(36).slice(2, 7)}`,
      sourceId,
      sourcePageIndex: i,
      rawWidth,
      rawHeight,
      originalRotation,
      userRotation: 0,
      mediaBoxX,
      mediaBoxY,
      isScannedCandidate: false,
      ocrCompleted: false,
    });
  }

  return { pdfProxy, pages };
}

/**
 * Renders a PageDescriptor onto an HTMLCanvasElement at the given `zoom` level,
 * accounting for devicePixelRatio for razor-sharp text & vector graphics.
 */
export async function renderPageToCanvas(
  pageDesc: PageDescriptor,
  sourceBytesMap: Record<string, Uint8Array>,
  canvas: HTMLCanvasElement,
  zoom: number,
  options?: { maxPixelRatio?: number }
): Promise<{ cssWidth: number; cssHeight: number; pixelRatio: number }> {
  const prevTask = activeRenderTasks.get(canvas);
  if (prevTask) {
    try {
      prevTask.cancel();
    } catch {
      // Ignore cancel error
    }
    activeRenderTasks.delete(canvas);
  }

  const effectiveRotation = getEffectivePageRotation(pageDesc);
  const dpr = Math.min(
    options?.maxPixelRatio ?? 2,
    typeof window !== 'undefined' ? window.devicePixelRatio || 1 : 1
  );

  if (pageDesc.sourceId === 'blank') {
    const isSwapped = effectiveRotation === 90 || effectiveRotation === 270;
    const cssWidth = (isSwapped ? pageDesc.rawHeight : pageDesc.rawWidth) * zoom;
    const cssHeight = (isSwapped ? pageDesc.rawWidth : pageDesc.rawHeight) * zoom;

    canvas.width = Math.max(1, Math.round(cssWidth * dpr));
    canvas.height = Math.max(1, Math.round(cssHeight * dpr));
    canvas.style.width = `${cssWidth}px`;
    canvas.style.height = `${cssHeight}px`;

    const ctx = canvas.getContext('2d');
    if (ctx) {
      ctx.save();
      ctx.fillStyle = '#FFFFFF';
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      ctx.restore();
    }
    return { cssWidth, cssHeight, pixelRatio: dpr };
  }

  const bytes = sourceBytesMap[pageDesc.sourceId];
  if (!bytes) {
    throw new Error(`Missing PDF source buffer for "${pageDesc.sourceId}".`);
  }

  const pdfProxy = await getOrLoadPdfProxy(pageDesc.sourceId, bytes);
  const pdfPage = await pdfProxy.getPage(pageDesc.sourcePageIndex + 1);

  const cssViewport = pdfPage.getViewport({
    scale: zoom,
    rotation: effectiveRotation,
  });
  const renderViewport = pdfPage.getViewport({
    scale: zoom * dpr,
    rotation: effectiveRotation,
  });

  canvas.width = Math.max(1, Math.round(renderViewport.width));
  canvas.height = Math.max(1, Math.round(renderViewport.height));
  canvas.style.width = `${cssViewport.width}px`;
  canvas.style.height = `${cssViewport.height}px`;

  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) {
    throw new Error('Unable to acquire 2D rendering context for PDF canvas.');
  }

  ctx.fillStyle = '#FFFFFF';
  ctx.fillRect(0, 0, canvas.width, canvas.height);

  const renderTask = pdfPage.render({
    canvasContext: ctx,
    canvas,
    viewport: renderViewport,
  });

  activeRenderTasks.set(canvas, renderTask);

  try {
    await renderTask.promise;
  } catch (err: unknown) {
    const name = (err as { name?: string })?.name;
    if (name !== 'RenderingCancelledException') {
      throw err;
    }
  } finally {
    if (activeRenderTasks.get(canvas) === renderTask) {
      activeRenderTasks.delete(canvas);
    }
  }

  return {
    cssWidth: cssViewport.width,
    cssHeight: cssViewport.height,
    pixelRatio: dpr,
  };
}

/**
 * Generates a compact JPEG/PNG thumbnail Data URL for a page descriptor.
 */
export async function generatePageThumbnail(
  pageDesc: PageDescriptor,
  sourceBytesMap: Record<string, Uint8Array>,
  targetWidthPx = 150
): Promise<string> {
  if (typeof document === 'undefined') return '';
  const offscreen = document.createElement('canvas');
  const effectiveRotation = getEffectivePageRotation(pageDesc);
  const displayWidth =
    effectiveRotation === 90 || effectiveRotation === 270
      ? pageDesc.rawHeight
      : pageDesc.rawWidth;
  const scale = Math.max(0.15, targetWidthPx / Math.max(1, displayWidth));

  await renderPageToCanvas(pageDesc, sourceBytesMap, offscreen, scale, {
    maxPixelRatio: 1,
  });
  return offscreen.toDataURL('image/jpeg', 0.82);
}

/**
 * Samples the perimeter pixels around a canonical text box on the rendered PDF canvas
 * so existing-text cover rectangles blend naturally with white or tinted page backgrounds.
 */
export function sampleCanvasBackgroundHex(
  canvas: HTMLCanvasElement | null,
  canonicalBox: { x: number; y: number; width: number; height: number },
  zoom: number
): string {
  if (!canvas) return '#FFFFFF';
  const ctx = canvas.getContext('2d');
  if (!ctx) return '#FFFFFF';

  const cssWidth = parseFloat(canvas.style.width) || canvas.width;
  const ratio = cssWidth > 0 ? canvas.width / cssWidth : 1;

  const px = Math.round(canonicalBox.x * zoom * ratio);
  const py = Math.round(canonicalBox.y * zoom * ratio);
  const pw = Math.max(2, Math.round(canonicalBox.width * zoom * ratio));
  const ph = Math.max(2, Math.round(canonicalBox.height * zoom * ratio));

  // Sample 6 perimeter points just outside the text glyph strokes
  const sampleCoords = [
    [Math.max(0, px - 3), Math.max(0, py - 3)],
    [Math.min(canvas.width - 1, px + Math.floor(pw / 2)), Math.max(0, py - 3)],
    [Math.min(canvas.width - 1, px + pw + 3), Math.max(0, py - 3)],
    [Math.max(0, px - 3), Math.min(canvas.height - 1, py + ph + 3)],
    [Math.min(canvas.width - 1, px + Math.floor(pw / 2)), Math.min(canvas.height - 1, py + ph + 3)],
    [Math.min(canvas.width - 1, px + pw + 3), Math.min(canvas.height - 1, py + ph + 3)],
  ];

  const rgbSamples: Array<[number, number, number]> = [];
  for (const [sx, sy] of sampleCoords) {
    try {
      const data = ctx.getImageData(sx, sy, 1, 1).data;
      if (data[3] > 200) {
        rgbSamples.push([data[0], data[1], data[2]]);
      }
    } catch {
      return '#FFFFFF';
    }
  }

  if (rgbSamples.length === 0) return '#FFFFFF';

  // Pick brightest perimeter sample to ignore accidental neighboring glyph/border pixels
  rgbSamples.sort((a, b) => a[0] + a[1] + a[2] - (b[0] + b[1] + b[2]));
  const brightest = rgbSamples[rgbSamples.length - 1];
  const toHex = (v: number) => v.toString(16).padStart(2, '0').toUpperCase();
  return `#${toHex(brightest[0])}${toHex(brightest[1])}${toHex(brightest[2])}`;
}

function rgbToHex(r: number, g: number, b: number): string {
  const toHex = (v: number) =>
    Math.max(0, Math.min(255, Math.round(v)))
      .toString(16)
      .padStart(2, '0')
      .toUpperCase();
  return `#${toHex(r)}${toHex(g)}${toHex(b)}`;
}

function colorDistance(
  a: [number, number, number],
  b: [number, number, number]
): number {
  const dr = a[0] - b[0];
  const dg = a[1] - b[1];
  const db = a[2] - b[2];
  return Math.sqrt(dr * dr + dg * dg + db * db);
}

/**
 * Samples the dominant foreground text/ink color inside a canonical bounding box
 * by selecting pixels farthest in RGB distance from the sampled background color.
 */
export function sampleCanvasTextColorHex(
  canvas: HTMLCanvasElement | null,
  canonicalBox: { x: number; y: number; width: number; height: number },
  zoom: number,
  bgHex = '#FFFFFF'
): string {
  if (!canvas) return '#0F172A';
  const ctx = canvas.getContext('2d');
  if (!ctx) return '#0F172A';

  const cssWidth = parseFloat(canvas.style.width) || canvas.width;
  const ratio = cssWidth > 0 ? canvas.width / cssWidth : 1;

  const px = Math.max(0, Math.round(canonicalBox.x * zoom * ratio));
  const py = Math.max(0, Math.round(canonicalBox.y * zoom * ratio));
  const pw = Math.max(2, Math.round(canonicalBox.width * zoom * ratio));
  const ph = Math.max(2, Math.round(canonicalBox.height * zoom * ratio));

  const safeW = Math.min(pw, canvas.width - px);
  const safeH = Math.min(ph, canvas.height - py);
  if (safeW < 2 || safeH < 2) return '#0F172A';

  const cleanBg = (bgHex || '#FFFFFF').replace('#', '');
  const bgRgb: [number, number, number] = [
    parseInt(cleanBg.slice(0, 2), 16) || 255,
    parseInt(cleanBg.slice(2, 4), 16) || 255,
    parseInt(cleanBg.slice(4, 6), 16) || 255,
  ];

  let imgData: ImageData;
  try {
    imgData = ctx.getImageData(px, py, safeW, safeH);
  } catch {
    return '#0F172A';
  }

  const candidates: Array<{ r: number; g: number; b: number; dist: number }> = [];
  const stepX = Math.max(1, Math.floor(safeW / 48));
  const stepY = Math.max(1, Math.floor(safeH / 24));

  for (let y = 0; y < safeH; y += stepY) {
    for (let x = 0; x < safeW; x += stepX) {
      const idx = (y * safeW + x) * 4;
      const a = imgData.data[idx + 3];
      if (a < 180) continue;
      const r = imgData.data[idx];
      const g = imgData.data[idx + 1];
      const b = imgData.data[idx + 2];
      const dist = colorDistance([r, g, b], bgRgb);
      if (dist > 45) {
        candidates.push({ r, g, b, dist });
      }
    }
  }

  if (candidates.length === 0) return '#0F172A';

  // Average the top 25% highest-contrast ink pixels to avoid anti-aliased edge washout
  candidates.sort((a, b) => b.dist - a.dist);
  const sampleCount = Math.max(1, Math.ceil(candidates.length * 0.25));
  let sumR = 0;
  let sumG = 0;
  let sumB = 0;
  for (let i = 0; i < sampleCount; i++) {
    sumR += candidates[i].r;
    sumG += candidates[i].g;
    sumB += candidates[i].b;
  }
  return rgbToHex(sumR / sampleCount, sumG / sampleCount, sumB / sampleCount);
}

export interface ScannedRegionEstimate {
  fontSizePt: number;
  fontWeight: 'normal' | 'bold';
  textColor: string;
  bgColor: string;
  inkCoverage: number;
  estimatedLineCount: number;
}

/**
 * Analyzes a user-drawn rectangle over raster/scanned PDF content on the rendered canvas
 * to estimate font size (in pt), weight (bold vs regular), ink color, and background color.
 */
export function analyzeScannedRegion(
  canvas: HTMLCanvasElement | null,
  canonicalBox: { x: number; y: number; width: number; height: number },
  zoom: number
): ScannedRegionEstimate {
  const bgColor = sampleCanvasBackgroundHex(canvas, canonicalBox, zoom);
  const textColor = sampleCanvasTextColorHex(canvas, canonicalBox, zoom, bgColor);

  const fallbackHeight = Math.max(6, canonicalBox.height * 0.72);
  if (!canvas) {
    return {
      fontSizePt: Number(Math.max(6, Math.min(72, fallbackHeight)).toFixed(1)),
      fontWeight: 'normal',
      textColor,
      bgColor,
      inkCoverage: 0,
      estimatedLineCount: 1,
    };
  }

  const ctx = canvas.getContext('2d');
  if (!ctx) {
    return {
      fontSizePt: Number(Math.max(6, Math.min(72, fallbackHeight)).toFixed(1)),
      fontWeight: 'normal',
      textColor,
      bgColor,
      inkCoverage: 0,
      estimatedLineCount: 1,
    };
  }

  const cssWidth = parseFloat(canvas.style.width) || canvas.width;
  const ratio = cssWidth > 0 ? canvas.width / cssWidth : 1;

  const px = Math.max(0, Math.round(canonicalBox.x * zoom * ratio));
  const py = Math.max(0, Math.round(canonicalBox.y * zoom * ratio));
  const pw = Math.max(4, Math.min(canvas.width - px, Math.round(canonicalBox.width * zoom * ratio)));
  const ph = Math.max(4, Math.min(canvas.height - py, Math.round(canonicalBox.height * zoom * ratio)));

  const cleanBg = bgColor.replace('#', '');
  const bgRgb: [number, number, number] = [
    parseInt(cleanBg.slice(0, 2), 16) || 255,
    parseInt(cleanBg.slice(2, 4), 16) || 255,
    parseInt(cleanBg.slice(4, 6), 16) || 255,
  ];

  let imgData: ImageData;
  try {
    imgData = ctx.getImageData(px, py, pw, ph);
  } catch {
    return {
      fontSizePt: Number(Math.max(6, Math.min(72, fallbackHeight)).toFixed(1)),
      fontWeight: 'normal',
      textColor,
      bgColor,
      inkCoverage: 0,
      estimatedLineCount: 1,
    };
  }

  const rowHasInk = new Array<boolean>(ph).fill(false);
  let totalInkPixels = 0;
  let activeInkAreaPixels = 0;

  for (let y = 0; y < ph; y++) {
    let rowInkCount = 0;
    for (let x = 0; x < pw; x++) {
      const idx = (y * pw + x) * 4;
      const dist = colorDistance(
        [imgData.data[idx], imgData.data[idx + 1], imgData.data[idx + 2]],
        bgRgb
      );
      if (dist > 55) {
        rowInkCount++;
        totalInkPixels++;
      }
    }
    if (rowInkCount >= Math.max(1, Math.floor(pw * 0.015))) {
      rowHasInk[y] = true;
      activeInkAreaPixels += pw;
    }
  }

  // Group consecutive inked rows into text bands (lines)
  const bands: Array<{ start: number; end: number; height: number }> = [];
  let inBand = false;
  let start = 0;
  for (let y = 0; y < ph; y++) {
    if (rowHasInk[y] && !inBand) {
      inBand = true;
      start = y;
    } else if (!rowHasInk[y] && inBand) {
      inBand = false;
      if (y - start >= 3) {
        bands.push({ start, end: y - 1, height: y - start });
      }
    }
  }
  if (inBand && ph - start >= 3) {
    bands.push({ start, end: ph - 1, height: ph - start });
  }

  const estimatedLineCount = Math.max(1, bands.length);
  const avgBandPx =
    bands.length > 0
      ? bands.reduce((acc, b) => acc + b.height, 0) / bands.length
      : ph * 0.72;

  // Convert pixel cap/glyph band height back to canonical PDF points (72 DPI)
  const ptPerPixel = 1 / Math.max(0.05, zoom * ratio);
  const estimatedFontSizePt = Math.max(
    6,
    Math.min(72, avgBandPx * ptPerPixel * 1.18)
  );
  const inkCoverage =
    activeInkAreaPixels > 0 ? totalInkPixels / activeInkAreaPixels : 0;

  return {
    fontSizePt: Number(estimatedFontSizePt.toFixed(1)),
    fontWeight: inkCoverage > 0.34 ? 'bold' : 'normal',
    textColor,
    bgColor,
    inkCoverage: Number(inkCoverage.toFixed(3)),
    estimatedLineCount,
  };
}

