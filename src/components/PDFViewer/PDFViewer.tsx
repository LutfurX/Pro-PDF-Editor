import React, { useEffect, useRef, useState } from 'react';
import {
  ChevronLeft,
  ChevronRight,
  ScanLine,
  Eye,
  EyeOff,
  Loader2,
  ScanSearch,
  Eraser,
} from 'lucide-react';
import { useEditorStore } from '../../store/editorStore';
import { useEditor } from '../../hooks/useEditor';
import {
  analyzeScannedRegion,
  renderPageToCanvas,
  sampleCanvasBackgroundHex,
  sampleCanvasTextColorHex,
} from '../../services/pdfRenderer';
import { extractPageTextRegions } from '../../services/pdfTextExtractor';
import {
  recognizeScannedPageText,
  type OcrLanguageOption,
} from '../../services/ocrService';
import { getPageDisplayDimensions } from '../../utils/coordinateConverter';
import { buildRecognizedFontInfo, ptToPx96 } from '../../utils/fontManager';
import type { ExtractedTextItem } from '../../types/pdf';
import { FabricOverlayCanvas } from '../TextEditor/FabricOverlayCanvas';
import { ExistingTextPopover } from '../TextEditor/ExistingTextPopover';

interface PDFViewerProps {
  workspaceRef: React.RefObject<HTMLDivElement | null>;
}

interface DragRectState {
  startX: number;
  startY: number;
  currentX: number;
  currentY: number;
}

export const PDFViewer: React.FC<PDFViewerProps> = ({ workspaceRef }) => {
  const pdfCanvasRef = useRef<HTMLCanvasElement>(null);

  const [ocrLang, setOcrLang] = useState<OcrLanguageOption>('eng');
  const [isRunningOcr, setIsRunningOcr] = useState(false);
  const [ocrProgressText, setOcrProgressText] = useState('');
  const [ocrPercent, setOcrPercent] = useState(0);
  const [sampledBgForPopover, setSampledBgForPopover] = useState('#FFFFFF');
  const [sampledTextForPopover, setSampledTextForPopover] = useState('#0F172A');
  const [dragRect, setDragRect] = useState<DragRectState | null>(null);
  const [eraseDragRect, setEraseDragRect] = useState<DragRectState | null>(null);

  const pages = useEditorStore((s) => s.pages);
  const currentPageIndex = useEditorStore((s) => s.currentPageIndex);
  const sourceBytesMap = useEditorStore((s) => s.sourceBytesMap);
  const zoom = useEditorStore((s) => s.zoom);
  const activeTool = useEditorStore((s) => s.activeTool);
  const extractedTextByPage = useEditorStore((s) => s.extractedTextByPage);
  const showExtractedTextRegions = useEditorStore(
    (s) => s.showExtractedTextRegions
  );
  const setShowExtractedTextRegions = useEditorStore(
    (s) => s.setShowExtractedTextRegions
  );
  const selectedObjectId = useEditorStore((s) => s.selectedObjectId);
  const setSelectedObjectId = useEditorStore((s) => s.setSelectedObjectId);
  const editingExtractedItem = useEditorStore((s) => s.editingExtractedItem);
  const setEditingExtractedItem = useEditorStore(
    (s) => s.setEditingExtractedItem
  );
  const recognizedFontInfo = useEditorStore((s) => s.recognizedFontInfo);
  const setRecognizedFontInfo = useEditorStore((s) => s.setRecognizedFontInfo);
  const setCurrentPageIndex = useEditorStore((s) => s.setCurrentPageIndex);
  const setExtractedTextForPage = useEditorStore(
    (s) => s.setExtractedTextForPage
  );
  const applyOcrResultsToPage = useEditorStore((s) => s.applyOcrResultsToPage);
  const customFonts = useEditorStore((s) => s.customFonts);
  const addToast = useEditorStore((s) => s.addToast);

  const {
    currentPage,
    currentPageObjects,
    insertTextAt,
    removeAreaWithMask,
    addTextInErasedArea,
    commitExtractedTextReplacement,
    updateObject,
  } = useEditor();

  // 1. Render PDF page onto background canvas whenever page, rotation, or zoom changes
  useEffect(() => {
    const canvas = pdfCanvasRef.current;
    if (!currentPage || !canvas) return;

    let cancelled = false;
    renderPageToCanvas(currentPage, sourceBytesMap, canvas, zoom).catch(
      (err: unknown) => {
        if (!cancelled) {
          addToast({
            kind: 'error',
            title: 'Page Render Error',
            message:
              (err as { message?: string })?.message ||
              'Failed to render PDF page.',
          });
        }
      }
    );

    return () => {
      cancelled = true;
    };
  }, [currentPage, sourceBytesMap, zoom, addToast]);

  // 2. Extract selectable text regions for current page if not yet cached
  useEffect(() => {
    if (!currentPage) return;
    if (extractedTextByPage[currentPage.id] !== undefined) return;

    let cancelled = false;
    extractPageTextRegions(currentPage, sourceBytesMap)
      .then(({ items, isScannedCandidate }) => {
        if (!cancelled) {
          setExtractedTextForPage(currentPage.id, items, isScannedCandidate);
        }
      })
      .catch(() => {
        if (!cancelled) {
          setExtractedTextForPage(currentPage.id, [], false);
        }
      });

    return () => {
      cancelled = true;
    };
  }, [currentPage, sourceBytesMap, extractedTextByPage, setExtractedTextForPage]);

  if (!currentPage) {
    return (
      <main className="flex-1 flex items-center justify-center bg-slate-100 dark:bg-slate-950 text-slate-500">
        No page selected.
      </main>
    );
  }

  const displayDims = getPageDisplayDimensions(currentPage);
  const canvasWidthPx = Math.round(displayDims.width * zoom);
  const canvasHeightPx = Math.round(displayDims.height * zoom);
  const extractedItems = extractedTextByPage[currentPage.id] || [];

  const replacedRegionIds = new Set(
    currentPageObjects
      .filter(
        (o) =>
          (o.type === 'text-replacement' || o.type === 'erase') &&
          o.sourceRegionId
      )
      .map((o) =>
        o.type === 'text-replacement' || o.type === 'erase'
          ? o.sourceRegionId!
          : ''
      )
  );

  const handleCopyText = (text: string) => {
    if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
      void navigator.clipboard.writeText(text).then(() => {
        addToast({
          kind: 'success',
          title: 'Copied to Clipboard',
          message: `"${text.slice(0, 48)}${text.length > 48 ? '…' : ''}"`,
        });
      });
    } else {
      addToast({
        kind: 'info',
        title: 'Copy Unavailable',
        message: 'Select and copy the text manually from the input field.',
      });
    }
  };

  const recognizeExtractedItem = (item: ExtractedTextItem) => {
    const bgHex = sampleCanvasBackgroundHex(pdfCanvasRef.current, item, zoom);
    const textHex = sampleCanvasTextColorHex(
      pdfCanvasRef.current,
      item,
      zoom,
      bgHex
    );
    const info = buildRecognizedFontInfo({
      item,
      textColor: textHex,
      bgColor: bgHex,
    });
    setRecognizedFontInfo(info);
    setSelectedObjectId(null);
    setEditingExtractedItem(null);
  };

  const handleRunOcr = async () => {
    if (isRunningOcr) return;
    setIsRunningOcr(true);
    setOcrPercent(5);
    setOcrProgressText('Preparing scanned page...');

    try {
      const result = await recognizeScannedPageText({
        pageDesc: currentPage,
        sourceBytesMap,
        language: ocrLang,
        onProgress: ({ status, progress }) => {
          setOcrProgressText(status);
          setOcrPercent(progress);
        },
      });

      if (result.extractedItems.length === 0) {
        addToast({
          kind: 'warning',
          title: 'No Text Detected by OCR',
          message:
            'Tesseract completed, but no clear text lines were found above the confidence threshold.',
        });
      } else {
        applyOcrResultsToPage(currentPage.id, result.extractedItems);
        const skippedNote =
          result.skippedNoiseCount > 0
            ? ` Filtered out ${result.skippedNoiseCount} noisy logo/stamp region${
                result.skippedNoiseCount === 1 ? '' : 's'
              }.`
            : '';
        addToast({
          kind: 'success',
          title: 'OCR Completed — Original Scan Preserved',
          message: `Found ${result.extractedItems.length} selectable line${
            result.extractedItems.length === 1 ? '' : 's'
          } (avg ${Math.round(result.averageConfidence)}%). Click any dashed line to edit it.${skippedNote}`,
        });
      }
    } catch (err: unknown) {
      addToast({
        kind: 'error',
        title: 'OCR Failed',
        message:
          (err as { message?: string })?.message ||
          'Optical character recognition encountered an error.',
      });
    } finally {
      setIsRunningOcr(false);
    }
  };

  const handleDragPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (activeTool !== 'font-recognize') return;
    const rect = e.currentTarget.getBoundingClientRect();
    const x = Math.max(0, Math.min(canvasWidthPx, e.clientX - rect.left));
    const y = Math.max(0, Math.min(canvasHeightPx, e.clientY - rect.top));
    e.currentTarget.setPointerCapture(e.pointerId);
    setDragRect({ startX: x, startY: y, currentX: x, currentY: y });
  };

  const handleDragPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!dragRect) return;
    const rect = e.currentTarget.getBoundingClientRect();
    const x = Math.max(0, Math.min(canvasWidthPx, e.clientX - rect.left));
    const y = Math.max(0, Math.min(canvasHeightPx, e.clientY - rect.top));
    setDragRect((prev) => (prev ? { ...prev, currentX: x, currentY: y } : null));
  };

  const handleDragPointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!dragRect) return;
    try {
      e.currentTarget.releasePointerCapture(e.pointerId);
    } catch {
      // Ignore if capture was already released
    }

    const leftPx = Math.min(dragRect.startX, dragRect.currentX);
    const topPx = Math.min(dragRect.startY, dragRect.currentY);
    const widthPx = Math.abs(dragRect.currentX - dragRect.startX);
    const heightPx = Math.abs(dragRect.currentY - dragRect.startY);
    setDragRect(null);

    if (widthPx < 10 || heightPx < 8) {
      return;
    }

    const canonicalBox = {
      x: Number((leftPx / zoom).toFixed(2)),
      y: Number((topPx / zoom).toFixed(2)),
      width: Number((widthPx / zoom).toFixed(2)),
      height: Number((heightPx / zoom).toFixed(2)),
    };

    const estimate = analyzeScannedRegion(
      pdfCanvasRef.current,
      canonicalBox,
      zoom
    );

    const info = {
      id: `rec_scan_${Date.now()}`,
      pageId: currentPage.id,
      source: 'scanned-estimate' as const,
      scriptType: 'english' as const,
      sampleText: '',
      rawFontName: 'Raster / Scanned Image',
      matchedFontFamily: 'Helvetica',
      fontSizePt: estimate.fontSizePt,
      fontSizePx96: ptToPx96(estimate.fontSizePt),
      fontWeight: estimate.fontWeight,
      fontStyle: 'normal' as const,
      textColor: estimate.textColor,
      bgColor: estimate.bgColor,
      isUnsupportedFont: true,
      confidenceNote: `Estimated from raster pixel bounds (${estimate.estimatedLineCount} line${
        estimate.estimatedLineCount === 1 ? '' : 's'
      }, ${Math.round(estimate.inkCoverage * 100)}% ink density). Pick the closest font in the inspector.`,
      region: canonicalBox,
    };

    setRecognizedFontInfo(info);
    setSelectedObjectId(null);
    setEditingExtractedItem(null);
  };

  const handleErasePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (activeTool !== 'erase') return;
    const rect = e.currentTarget.getBoundingClientRect();
    const x = Math.max(0, Math.min(canvasWidthPx, e.clientX - rect.left));
    const y = Math.max(0, Math.min(canvasHeightPx, e.clientY - rect.top));
    e.currentTarget.setPointerCapture(e.pointerId);
    setEraseDragRect({ startX: x, startY: y, currentX: x, currentY: y });
  };

  const handleErasePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!eraseDragRect) return;
    const rect = e.currentTarget.getBoundingClientRect();
    const x = Math.max(0, Math.min(canvasWidthPx, e.clientX - rect.left));
    const y = Math.max(0, Math.min(canvasHeightPx, e.clientY - rect.top));
    setEraseDragRect((prev) =>
      prev ? { ...prev, currentX: x, currentY: y } : null
    );
  };

  const handleErasePointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!eraseDragRect) return;
    try {
      e.currentTarget.releasePointerCapture(e.pointerId);
    } catch {
      // Ignore if capture was already released
    }

    const leftPx = Math.min(eraseDragRect.startX, eraseDragRect.currentX);
    const topPx = Math.min(eraseDragRect.startY, eraseDragRect.currentY);
    const widthPx = Math.abs(eraseDragRect.currentX - eraseDragRect.startX);
    const heightPx = Math.abs(eraseDragRect.currentY - eraseDragRect.startY);
    setEraseDragRect(null);

    if (widthPx < 8 || heightPx < 6) {
      return;
    }

    const canonicalBox = {
      x: Number((leftPx / zoom).toFixed(2)),
      y: Number((topPx / zoom).toFixed(2)),
      width: Number((widthPx / zoom).toFixed(2)),
      height: Number((heightPx / zoom).toFixed(2)),
    };

    const bgHex = sampleCanvasBackgroundHex(
      pdfCanvasRef.current,
      canonicalBox,
      zoom
    );
    removeAreaWithMask(canonicalBox, { color: bgHex, opacity: 1 });
  };

  const isEditPdfTextMode = activeTool === 'edit-pdf-text';
  const isFontRecognizeMode = activeTool === 'font-recognize';
  const isEraseMode = activeTool === 'erase';
  const allowRegionClicks =
    isEditPdfTextMode || isFontRecognizeMode || isEraseMode;

  const normalizedDragOverlay = dragRect
    ? {
        left: Math.min(dragRect.startX, dragRect.currentX),
        top: Math.min(dragRect.startY, dragRect.currentY),
        width: Math.abs(dragRect.currentX - dragRect.startX),
        height: Math.abs(dragRect.currentY - dragRect.startY),
      }
    : null;

  const normalizedEraseOverlay = eraseDragRect
    ? {
        left: Math.min(eraseDragRect.startX, eraseDragRect.currentX),
        top: Math.min(eraseDragRect.startY, eraseDragRect.currentY),
        width: Math.abs(eraseDragRect.currentX - eraseDragRect.startX),
        height: Math.abs(eraseDragRect.currentY - eraseDragRect.startY),
      }
    : null;

  return (
    <main
      ref={workspaceRef}
      aria-label="PDF Document Workspace"
      className="flex-1 relative overflow-auto bg-slate-200/75 dark:bg-slate-950 flex flex-col items-center p-6"
    >
      {/* Contextual Mode / Scanned OCR Banner */}
      <div className="w-full max-w-4xl mb-4 space-y-2 shrink-0">
        {currentPage.isScannedCandidate && (
          <div
            role="region"
            aria-label="Scanned PDF OCR Notice"
            className="rounded-xl bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-800/70 px-4 py-3 flex flex-wrap items-center justify-between gap-3"
          >
            <div className="space-y-0.5">
              <div className="flex items-center gap-2 text-sm font-semibold text-amber-950 dark:text-amber-200">
                <ScanLine className="w-4 h-4 text-amber-700 dark:text-amber-400 shrink-0" />
                <span>
                  {currentPage.ocrCompleted
                    ? 'OCR complete — click any dashed text line to edit while keeping the original scan intact.'
                    : 'This page appears to contain scanned content. Use OCR for text or Font Recognize to drag-measure any line.'}
                </span>
              </div>
              <p className="text-xs text-amber-800/90 dark:text-amber-300/80">
                {currentPage.ocrCompleted
                  ? 'No white boxes are added over your document. Only the specific line you choose to edit gets replaced, and you can lower Mask Opacity inside the edit popover to preserve watermarks.'
                  : 'OCR keeps your original scanned page intact as background. With Font Recognize active, drag a box around any scanned word to estimate its pt/px size, weight, and ink color.'}
              </p>
            </div>

            <div className="flex items-center gap-2 shrink-0">
              <label htmlFor="ocr-language-select" className="sr-only">
                OCR Language
              </label>
              <select
                id="ocr-language-select"
                value={ocrLang}
                disabled={isRunningOcr}
                onChange={(e) => setOcrLang(e.target.value as OcrLanguageOption)}
                className="px-2.5 py-1.5 text-xs font-medium rounded-lg border border-amber-300 dark:border-amber-700 bg-white dark:bg-slate-900 text-slate-800 dark:text-slate-100"
              >
                <option value="eng">English (eng)</option>
                <option value="ben">Bengali / বাংলা (ben)</option>
                <option value="eng+ben">English + Bengali</option>
              </select>

              <button
                type="button"
                disabled={isRunningOcr}
                onClick={() => void handleRunOcr()}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-white bg-amber-600 hover:bg-amber-700 disabled:opacity-60 rounded-lg transition-colors whitespace-nowrap cursor-pointer"
              >
                {isRunningOcr ? (
                  <>
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    <span className="tabular-nums">{ocrPercent}%</span>
                  </>
                ) : (
                  <>
                    <ScanLine className="w-3.5 h-3.5" />
                    <span>Run OCR</span>
                  </>
                )}
              </button>
            </div>

            {isRunningOcr && (
              <div className="w-full pt-1 space-y-1">
                <div className="flex justify-between text-[11px] text-amber-800 dark:text-amber-300">
                  <span>{ocrProgressText}</span>
                  <span className="font-mono tabular-nums">{ocrPercent}%</span>
                </div>
                <div className="w-full h-1.5 bg-amber-200/70 dark:bg-amber-900/50 rounded-full overflow-hidden">
                  <div
                    className="h-full bg-amber-600 transition-transform duration-150 origin-left"
                    style={{
                      transform: `scaleX(${Math.max(0.04, ocrPercent / 100)})`,
                    }}
                  />
                </div>
              </div>
            )}
          </div>
        )}

        {/* Contextual Mode Status Bar */}
        {(extractedItems.length > 0 || isFontRecognizeMode || isEraseMode) && (
          <div className="rounded-lg bg-white/90 dark:bg-slate-900/90 border border-slate-200 dark:border-slate-800 px-3.5 py-2 flex flex-wrap items-center justify-between gap-2 text-xs">
            <span className="text-slate-600 dark:text-slate-300 inline-flex items-center gap-2">
              {isEraseMode ? (
                <>
                  <Eraser className="w-3.5 h-3.5 text-rose-600 dark:text-rose-400 shrink-0" />
                  <span>
                    <strong>Remove Text Mode:</strong> Click any highlighted line or drag a box over any text/stamp to remove it. Afterwards click <strong>Add Text Here</strong> or switch to <strong>Text Tool</strong> to type in that exact spot.
                  </span>
                </>
              ) : isFontRecognizeMode ? (
                <>
                  <ScanSearch className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400 shrink-0" />
                  <span>
                    <strong>Font Recognize Mode:</strong> Click any highlighted text line to inspect exact metadata, or drag a rectangle over scanned/image text to estimate font size, weight, and colors.
                  </span>
                </>
              ) : isEditPdfTextMode ? (
                <span>
                  <strong>Edit PDF Text Mode:</strong> Click any highlighted text region below to modify or remove original PDF text.
                </span>
              ) : (
                <span>
                  Detected <strong className="font-mono tabular-nums">{extractedItems.length}</strong> selectable PDF text regions on this page. Switch to <strong>Edit PDF Text</strong>, <strong>Remove Text</strong>, or <strong>Font Recognize</strong> to inspect.
                </span>
              )}
            </span>

            {extractedItems.length > 0 && (
              <button
                type="button"
                onClick={() => setShowExtractedTextRegions(!showExtractedTextRegions)}
                className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors whitespace-nowrap cursor-pointer"
              >
                {showExtractedTextRegions ? (
                  <>
                    <EyeOff className="w-3.5 h-3.5" />
                    <span>Hide Regions</span>
                  </>
                ) : (
                  <>
                    <Eye className="w-3.5 h-3.5" />
                    <span>Show Regions</span>
                  </>
                )}
              </button>
            )}
          </div>
        )}
      </div>

      {/* Centered PDF Page Stage */}
      <div className="my-auto flex items-center justify-center">
        <div
          data-testid="pdf-page-stage"
          style={{
            width: `${canvasWidthPx}px`,
            height: `${canvasHeightPx}px`,
          }}
          className="relative bg-white shadow-md ring-1 ring-slate-300 dark:ring-slate-700 select-none shrink-0"
        >
          {/* Layer 1: Crisp PDF.js Background Canvas */}
          <canvas
            ref={pdfCanvasRef}
            data-testid="pdf-render-canvas"
            className="block absolute inset-0 z-0"
          />

          {/* Layer 2: Selectable Existing PDF Text Regions */}
          {showExtractedTextRegions && extractedItems.length > 0 && (
            <div
              aria-label="Extracted PDF Text Regions"
              className={`absolute inset-0 ${
                allowRegionClicks ? 'z-30 pointer-events-auto' : 'z-10 pointer-events-none'
              }`}
            >
              {extractedItems.map((item) => {
                const isAlreadyReplaced = replacedRegionIds.has(item.id);
                if (isAlreadyReplaced) return null;

                const isSelectedForPopover =
                  editingExtractedItem?.id === item.id;
                const isSelectedForRecognize =
                  recognizedFontInfo?.sourceRegionId === item.id;

                return (
                  <button
                    key={item.id}
                    type="button"
                    aria-label={
                      isEraseMode
                        ? `Remove PDF text: ${item.text.slice(0, 60)}`
                        : isFontRecognizeMode
                        ? `Inspect font: ${item.text.slice(0, 60)}`
                        : `Edit PDF text: ${item.text.slice(0, 60)}`
                    }
                    title={
                      isEraseMode
                        ? `Click to remove "${item.text}"`
                        : isFontRecognizeMode
                        ? `Click to detect font for "${item.text}"`
                        : isEditPdfTextMode
                        ? `Click to edit "${item.text}"`
                        : item.text
                    }
                    onClick={(e) => {
                      e.stopPropagation();
                      if (isEraseMode) {
                        const bgHex = sampleCanvasBackgroundHex(
                          pdfCanvasRef.current,
                          item,
                          zoom
                        );
                        removeAreaWithMask(
                          {
                            x: Math.max(0, item.x - 1.2),
                            y: Math.max(0, item.y - 0.8),
                            width: item.width + 2.4,
                            height: item.height + 1.6,
                          },
                          {
                            color: bgHex,
                            opacity: 1,
                            sourceRegionId: item.id,
                            originalText: item.text,
                          }
                        );
                        return;
                      }
                      if (isFontRecognizeMode) {
                        recognizeExtractedItem(item);
                        return;
                      }
                      const bgHex = sampleCanvasBackgroundHex(
                        pdfCanvasRef.current,
                        item,
                        zoom
                      );
                      const textHex = sampleCanvasTextColorHex(
                        pdfCanvasRef.current,
                        item,
                        zoom,
                        bgHex
                      );
                      setSampledBgForPopover(bgHex);
                      setSampledTextForPopover(textHex);
                      setEditingExtractedItem(item);
                      setSelectedObjectId(null);
                    }}
                    style={{
                      left: `${item.x * zoom}px`,
                      top: `${item.y * zoom}px`,
                      width: `${Math.max(12, item.width * zoom)}px`,
                      height: `${Math.max(10, item.height * zoom)}px`,
                    }}
                    className={`absolute text-left rounded-[2px] transition-colors cursor-pointer ${
                      isSelectedForRecognize
                        ? 'ring-2 ring-emerald-600 bg-emerald-500/20'
                        : isSelectedForPopover
                        ? 'ring-2 ring-blue-600 bg-blue-500/15'
                        : isEraseMode
                        ? 'border border-dashed border-rose-500/70 bg-rose-500/5 hover:bg-rose-500/20 hover:border-rose-600'
                        : isFontRecognizeMode
                        ? 'border border-dashed border-emerald-500/70 bg-emerald-500/5 hover:bg-emerald-500/20 hover:border-emerald-600'
                        : isEditPdfTextMode
                        ? 'border border-dashed border-blue-500/60 bg-blue-500/5 hover:bg-blue-500/15 hover:border-blue-600'
                        : 'border border-dashed border-slate-400/35'
                    }`}
                  />
                );
              })}
            </div>
          )}

          {/* Layer 2b: Drag-to-Measure Layer for Scanned / Raster Text in Font Recognize Mode */}
          {isFontRecognizeMode && (
            <div
              data-testid="font-recognize-drag-layer"
              onPointerDown={handleDragPointerDown}
              onPointerMove={handleDragPointerMove}
              onPointerUp={handleDragPointerUp}
              onPointerCancel={() => setDragRect(null)}
              className="absolute inset-0 z-[25] cursor-crosshair"
            >
              {normalizedDragOverlay && (
                <div
                  style={{
                    left: `${normalizedDragOverlay.left}px`,
                    top: `${normalizedDragOverlay.top}px`,
                    width: `${normalizedDragOverlay.width}px`,
                    height: `${normalizedDragOverlay.height}px`,
                  }}
                  className="absolute border-2 border-emerald-600 bg-emerald-500/15 pointer-events-none"
                />
              )}
              {recognizedFontInfo?.source === 'scanned-estimate' &&
                recognizedFontInfo.region &&
                !normalizedDragOverlay && (
                  <div
                    style={{
                      left: `${recognizedFontInfo.region.x * zoom}px`,
                      top: `${recognizedFontInfo.region.y * zoom}px`,
                      width: `${recognizedFontInfo.region.width * zoom}px`,
                      height: `${recognizedFontInfo.region.height * zoom}px`,
                    }}
                    className="absolute border-2 border-dashed border-emerald-600 bg-emerald-500/10 pointer-events-none"
                  />
                )}
            </div>
          )}

          {/* Layer 2c: Drag-to-Erase Layer for Removing Arbitrary Text or Stamps */}
          {isEraseMode && (
            <div
              data-testid="erase-drag-layer"
              onPointerDown={handleErasePointerDown}
              onPointerMove={handleErasePointerMove}
              onPointerUp={handleErasePointerUp}
              onPointerCancel={() => setEraseDragRect(null)}
              className="absolute inset-0 z-[25] cursor-crosshair"
            >
              {normalizedEraseOverlay && (
                <div
                  style={{
                    left: `${normalizedEraseOverlay.left}px`,
                    top: `${normalizedEraseOverlay.top}px`,
                    width: `${normalizedEraseOverlay.width}px`,
                    height: `${normalizedEraseOverlay.height}px`,
                  }}
                  className="absolute border-2 border-dashed border-rose-600 bg-rose-500/15 pointer-events-none"
                />
              )}
            </div>
          )}

          {/* Layer 3: Interactive Fabric.js Overlay Canvas */}
          <FabricOverlayCanvas
            widthPx={canvasWidthPx}
            heightPx={canvasHeightPx}
            zoom={zoom}
            activeTool={activeTool}
            objects={currentPageObjects}
            selectedObjectId={selectedObjectId}
            customFonts={customFonts}
            pointerPassthrough={allowRegionClicks}
            onSelectObject={setSelectedObjectId}
            onUpdateObject={updateObject}
            onCanvasClickInsertText={(cx, cy) => {
              insertTextAt(cx, cy, 'New Text');
            }}
            onAddTextInErasedArea={(eraseObj) => {
              addTextInErasedArea(eraseObj, 'New Text');
            }}
          />

          {/* Layer 4: Contextual Popover for Replacing Existing PDF Text */}
          {editingExtractedItem &&
            editingExtractedItem.pageId === currentPage.id && (
              <ExistingTextPopover
                item={editingExtractedItem}
                zoom={zoom}
                sampledBgColor={sampledBgForPopover}
                sampledTextColor={sampledTextForPopover}
                onCopyText={handleCopyText}
                onCancel={() => setEditingExtractedItem(null)}
                onCommitReplacement={(replacementText, bgColor, options) => {
                  if (replacementText.trim() === '') {
                    removeAreaWithMask(
                      {
                        x: Math.max(0, editingExtractedItem.x - 1.2),
                        y: Math.max(0, editingExtractedItem.y - 0.8),
                        width: editingExtractedItem.width + 2.4,
                        height: editingExtractedItem.height + 1.6,
                      },
                      {
                        color: bgColor || '#FFFFFF',
                        opacity:
                          options?.coverOpacity !== undefined
                            ? options.coverOpacity
                            : 1,
                        sourceRegionId: editingExtractedItem.id,
                        originalText: editingExtractedItem.text,
                      }
                    );
                  } else {
                    commitExtractedTextReplacement(
                      editingExtractedItem,
                      replacementText,
                      bgColor,
                      options
                    );
                  }
                  setEditingExtractedItem(null);
                  useEditorStore.getState().setActiveTool('select');
                }}
              />
            )}
        </div>
      </div>

      {/* Bottom Floating Page Navigation Bar */}
      <div className="sticky bottom-2 mt-6 z-30 inline-flex items-center gap-2 px-3 py-1.5 rounded-lg bg-white/95 dark:bg-slate-900/95 border border-slate-200 dark:border-slate-800 shadow-sm text-xs">
        <button
          type="button"
          onClick={() => setCurrentPageIndex(currentPageIndex - 1)}
          disabled={currentPageIndex <= 0}
          aria-label="Previous Page"
          className="p-1 rounded hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-35 disabled:pointer-events-none cursor-pointer"
        >
          <ChevronLeft className="w-4 h-4" />
        </button>

        <span className="font-mono font-medium text-slate-700 dark:text-slate-200 tabular-nums px-1 whitespace-nowrap">
          Page {currentPageIndex + 1} of {pages.length}
        </span>

        <button
          type="button"
          onClick={() => setCurrentPageIndex(currentPageIndex + 1)}
          disabled={currentPageIndex >= pages.length - 1}
          aria-label="Next Page"
          className="p-1 rounded hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-35 disabled:pointer-events-none cursor-pointer"
        >
          <ChevronRight className="w-4 h-4" />
        </button>
      </div>
    </main>
  );
};
