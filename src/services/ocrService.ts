import Tesseract from 'tesseract.js';
import type { ExtractedTextItem, PageDescriptor } from '../types/pdf';
import { containsBengali } from '../utils/fontManager';
import { renderPageToCanvas } from './pdfRenderer';

export type OcrLanguageOption = 'eng' | 'ben' | 'eng+ben';

export interface OcrProgressUpdate {
  status: string;
  progress: number;
}

export interface RawOcrLineInput {
  text: string;
  confidence?: number;
  bbox: { x0: number; y0: number; x1: number; y1: number };
}

export interface OcrRunResult {
  extractedItems: ExtractedTextItem[];
  skippedNoiseCount: number;
  fullText: string;
  averageConfidence: number;
}

const VALID_GLYPH_REGEX = /[A-Za-z0-9\u0980-\u09FF]/;

/**
 * Pure helper that filters out low-confidence logo/emblem/watermark noise from Tesseract
 * and maps valid lines into canonical `ExtractedTextItem` regions.
 *
 * Returning selectable regions (instead of painting opaque white text boxes over the entire
 * scanned page) keeps seals, watermarks, logos, and untouched lines completely intact.
 */
export function filterAndMapOcrLines(params: {
  lines: RawOcrLineInput[];
  pageId: string;
  ocrScale: number;
  minConfidence?: number;
}): { items: ExtractedTextItem[]; skippedNoiseCount: number } {
  const { lines, pageId, ocrScale, minConfidence = 35 } = params;
  const safeScale = Math.max(0.5, ocrScale);
  const items: ExtractedTextItem[] = [];
  let skippedNoiseCount = 0;

  lines.forEach((line, idx) => {
    const cleanText = (line.text || '').replace(/\s+/g, ' ').trim();
    if (!cleanText || !VALID_GLYPH_REGEX.test(cleanText)) {
      skippedNoiseCount++;
      return;
    }

    const confidence =
      typeof line.confidence === 'number' ? line.confidence : 60;
    if (confidence < minConfidence) {
      skippedNoiseCount++;
      return;
    }

    const { x0, y0, x1, y1 } = line.bbox;
    const xPt = Number(Math.max(0, x0 / safeScale).toFixed(2));
    const yPt = Number(Math.max(0, y0 / safeScale).toFixed(2));
    const wPt = Number(Math.max(18, (x1 - x0) / safeScale).toFixed(2));
    const hPt = Number(Math.max(8, (y1 - y0) / safeScale).toFixed(2));

    // Reject giant bounding boxes caused by seals, emblems, or decorative borders
    if (hPt > 42 && (cleanText.length <= 16 || confidence < 75)) {
      skippedNoiseCount++;
      return;
    }

    // Reject tiny single-character specks with middling confidence
    if (cleanText.length === 1 && confidence < 70) {
      skippedNoiseCount++;
      return;
    }

    const estimatedFontSize = Number(
      Math.max(7, Math.min(28, hPt * 0.72)).toFixed(1)
    );
    const isBengali = containsBengali(cleanText);

    items.push({
      id: `ocr_${pageId}_${Date.now()}_${idx}`,
      pageId,
      text: cleanText,
      x: xPt,
      y: yPt,
      width: wPt,
      height: hPt,
      fontSize: estimatedFontSize,
      rawFontName: `OCR (Tesseract · ${Math.round(confidence)}%)`,
      mappedFontFamily: isBengali ? 'Noto Sans Bengali' : 'Helvetica',
      fontWeight: 'normal',
      fontStyle: 'normal',
      isUnsupportedFont: true,
    });
  });

  return { items, skippedNoiseCount };
}

/**
 * Gently suppresses light colored watermarks/stamps on the offscreen OCR copy only
 * (never modifying the displayed PDF canvas) so Tesseract reads dark ink more cleanly.
 */
function preprocessCanvasForOcr(canvas: HTMLCanvasElement): void {
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) return;

  try {
    const imgData = ctx.getImageData(0, 0, canvas.width, canvas.height);
    const d = imgData.data;

    for (let i = 0; i < d.length; i += 4) {
      const r = d[i];
      const g = d[i + 1];
      const b = d[i + 2];
      // Standard luminance
      const lum = 0.299 * r + 0.587 * g + 0.114 * b;

      // Light blue/tinted watermarks usually have higher blue channel & mid-high luminance
      const isLightTint = lum > 175 && b >= r;
      const v = isLightTint
        ? 255
        : lum < 125
        ? Math.max(0, Math.round(lum * 0.78))
        : Math.min(255, Math.round((lum - 125) * 1.65 + 125));

      d[i] = v;
      d[i + 1] = v;
      d[i + 2] = v;
    }

    ctx.putImageData(imgData, 0, 0);
  } catch {
    // Proceed with original rendered canvas if pixel read is blocked
  }
}

/**
 * Runs Tesseract.js v7 OCR on a scanned PDF page, returning selectable `ExtractedTextItem`
 * regions positioned accurately in canonical PDF point coordinates while keeping the original
 * scanned page image, seals, and watermarks 100% intact underneath.
 */
export async function recognizeScannedPageText(params: {
  pageDesc: PageDescriptor;
  sourceBytesMap: Record<string, Uint8Array>;
  language: OcrLanguageOption;
  onProgress?: (update: OcrProgressUpdate) => void;
}): Promise<OcrRunResult> {
  const { pageDesc, sourceBytesMap, language, onProgress } = params;

  onProgress?.({ status: 'Rendering high-resolution page scan...', progress: 5 });

  // Render at 2.0x scale (144 DPI) for crisp character recognition
  const ocrScale = 2.0;
  const offscreen = document.createElement('canvas');
  await renderPageToCanvas(pageDesc, sourceBytesMap, offscreen, ocrScale, {
    maxPixelRatio: 1,
  });
  preprocessCanvasForOcr(offscreen);

  let worker: Tesseract.Worker | null = null;
  try {
    onProgress?.({
      status: `Initializing Tesseract (${language})...`,
      progress: 12,
    });

    worker = await Tesseract.createWorker(language, 1, {
      logger: (msg) => {
        if (onProgress && typeof msg.progress === 'number') {
          const pct = Math.min(96, Math.round(15 + msg.progress * 80));
          onProgress({
            status: msg.status || 'Recognizing text...',
            progress: pct,
          });
        }
      },
    });

    // Crucial in Tesseract.js v7: pass `{ blocks: true, text: true }` in output parameter
    const result = await worker.recognize(
      offscreen,
      {},
      { blocks: true, text: true }
    );

    const data = result.data;
    const rawLines: RawOcrLineInput[] = [];
    const blocks = data.blocks || [];

    for (const block of blocks) {
      for (const para of block.paragraphs || []) {
        for (const line of para.lines || []) {
          rawLines.push({
            text: line.text || '',
            confidence: line.confidence,
            bbox: line.bbox,
          });
        }
      }
    }

    const { items: extractedItems, skippedNoiseCount } = filterAndMapOcrLines({
      lines: rawLines,
      pageId: pageDesc.id,
      ocrScale,
    });

    // Fallback if layout engine produced no structured blocks yet plain text exists
    if (extractedItems.length === 0 && data.text && data.text.trim()) {
      const fallbackLines = data.text
        .split('\n')
        .map((l) => l.trim())
        .filter((l) => VALID_GLYPH_REGEX.test(l));

      fallbackLines.forEach((lineText, idx) => {
        const isBengali = containsBengali(lineText);
        extractedItems.push({
          id: `ocr_${pageDesc.id}_${Date.now()}_fb_${idx}`,
          pageId: pageDesc.id,
          text: lineText,
          x: 48,
          y: 64 + idx * 22,
          width: Math.max(120, Math.min(480, lineText.length * 7.5)),
          height: 16,
          fontSize: 12,
          rawFontName: 'OCR (Tesseract)',
          mappedFontFamily: isBengali ? 'Noto Sans Bengali' : 'Helvetica',
          fontWeight: 'normal',
          fontStyle: 'normal',
          isUnsupportedFont: true,
        });
      });
    }

    onProgress?.({ status: 'OCR complete', progress: 100 });

    return {
      extractedItems,
      skippedNoiseCount,
      fullText: (data.text || '').trim(),
      averageConfidence:
        typeof data.confidence === 'number' ? data.confidence : 0,
    };
  } catch (err: unknown) {
    const msg =
      (err as { message?: string })?.message ||
      'OCR engine encountered an unexpected error.';
    throw new Error(
      `OCR recognition failed: ${msg}. Verify network connectivity for language data or try again.`
    );
  } finally {
    if (worker) {
      await worker.terminate().catch(() => undefined);
    }
  }
}
