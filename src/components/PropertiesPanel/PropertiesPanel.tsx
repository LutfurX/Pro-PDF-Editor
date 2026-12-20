import React, { useMemo, useRef } from 'react';
import {
  Bold,
  Italic,
  Underline,
  AlignLeft,
  AlignCenter,
  AlignRight,
  Copy,
  Trash2,
  Upload,
  RotateCcw,
  Type,
  Languages,
  PenTool,
  ScanSearch,
  X,
  Check,
  Eraser,
} from 'lucide-react';
import { useEditor } from '../../hooks/useEditor';
import { useEditorStore } from '../../store/editorStore';
import {
  BUILT_IN_FONTS,
  containsBengali,
  getCssFontStack,
  getFontOption,
  ptToPx96,
  registerCustomFontFile,
} from '../../utils/fontManager';
import {
  getEffectivePageRotation,
  getPageDisplayDimensions,
} from '../../utils/coordinateConverter';
import type {
  EraseEditorObject,
  ImageEditorObject,
  TextEditorObject,
} from '../../types/editor';
import type { RecognizedFontInfo } from '../../types/pdf';

const ENGLISH_FONTS = BUILT_IN_FONTS.filter((f) => f.group === 'english');
const BENGALI_WEB_FONTS = BUILT_IN_FONTS.filter((f) => f.group === 'bengali-web');
const BENGALI_CLASSIC_FONTS = BUILT_IN_FONTS.filter(
  (f) => f.group === 'bengali-classic'
);

interface GroupedFontOptionsProps {
  customFontNames: string[];
}

const GroupedFontOptions: React.FC<GroupedFontOptionsProps> = ({
  customFontNames,
}) => (
  <>
    <optgroup label="Bengali Web & Noto Fonts">
      {BENGALI_WEB_FONTS.map((f) => (
        <option key={f.family} value={f.family}>
          {f.label}
        </option>
      ))}
    </optgroup>
    <optgroup label="Classic / Local OS Bengali Fonts">
      {BENGALI_CLASSIC_FONTS.map((f) => (
        <option key={f.family} value={f.family}>
          {f.label}
        </option>
      ))}
    </optgroup>
    <optgroup label="Standard English Fonts">
      {ENGLISH_FONTS.map((f) => (
        <option key={f.family} value={f.family}>
          {f.label}
        </option>
      ))}
    </optgroup>
    {customFontNames.length > 0 && (
      <optgroup label="Custom Uploaded Fonts">
        {customFontNames.map((name) => (
          <option key={name} value={name}>
            {name} (Custom Embedded)
          </option>
        ))}
      </optgroup>
    )}
  </>
);

export const PropertiesPanel: React.FC = () => {
  const fontInputRef = useRef<HTMLInputElement>(null);

  const customFonts = useEditorStore((s) => s.customFonts);
  const addCustomFont = useEditorStore((s) => s.addCustomFont);
  const setSelectedObjectId = useEditorStore((s) => s.setSelectedObjectId);
  const setSignatureModalOpen = useEditorStore((s) => s.setSignatureModalOpen);
  const setActiveTool = useEditorStore((s) => s.setActiveTool);
  const zoom = useEditorStore((s) => s.zoom);
  const recognizedFontInfo = useEditorStore((s) => s.recognizedFontInfo);
  const setRecognizedFontInfo = useEditorStore((s) => s.setRecognizedFontInfo);
  const setDefaultTextStyle = useEditorStore((s) => s.setDefaultTextStyle);
  const addToast = useEditorStore((s) => s.addToast);

  const {
    currentPage,
    currentPageObjects,
    selectedObject,
    insertTextAt,
    typeOverWithRecognizedStyle,
    addTextInErasedArea,
    updateObject,
    deleteObject,
    duplicateObject,
  } = useEditor();

  const customFontNames = useMemo(
    () => customFonts.map((f) => f.familyName),
    [customFonts]
  );

  const handleUploadCustomFont = async (
    e: React.ChangeEvent<HTMLInputElement>
  ) => {
    const file = e.target.files?.[0];
    if (!file) return;
    e.target.value = '';

    try {
      const asset = await registerCustomFontFile(file);
      addCustomFont(asset);
      if (
        selectedObject &&
        (selectedObject.type === 'text' ||
          selectedObject.type === 'text-replacement')
      ) {
        updateObject(selectedObject.id, { fontFamily: asset.familyName });
      } else if (recognizedFontInfo) {
        setRecognizedFontInfo({
          ...recognizedFontInfo,
          matchedFontFamily: asset.familyName,
        });
      }
      addToast({
        kind: 'success',
        title: 'Custom Font Registered',
        message: `"${asset.familyName}" is ready for editing and PDF export.`,
      });
    } catch (err: unknown) {
      addToast({
        kind: 'error',
        title: 'Font Registration Error',
        message:
          (err as { message?: string })?.message ||
          'Unable to load custom font file.',
      });
    }
  };

  if (!currentPage) {
    return null;
  }

  const pageDims = getPageDisplayDimensions(currentPage);
  const effectiveRotation = getEffectivePageRotation(currentPage);

  return (
    <aside
      aria-label="Object Properties Panel"
      className="w-72 lg:w-80 bg-white dark:bg-slate-900 border-l border-slate-200 dark:border-slate-800 flex flex-col shrink-0 overflow-y-auto"
    >
      <input
        ref={fontInputRef}
        type="file"
        accept=".ttf,.otf"
        onChange={handleUploadCustomFont}
        className="sr-only"
        aria-label="Upload custom TTF or OTF font"
      />

      {selectedObject &&
      (selectedObject.type === 'text' ||
        selectedObject.type === 'text-replacement') ? (
        <TextObjectInspector
          object={selectedObject}
          customFontNames={customFontNames}
          onUploadFontClick={() => fontInputRef.current?.click()}
          onUpdate={(patch, coalesceKey) =>
            updateObject(selectedObject.id, patch, coalesceKey)
          }
          onDuplicate={() => duplicateObject(selectedObject.id)}
          onDelete={() => deleteObject(selectedObject.id)}
        />
      ) : selectedObject && selectedObject.type === 'erase' ? (
        <EraseObjectInspector
          object={selectedObject}
          onAddTextHere={() => addTextInErasedArea(selectedObject, 'New Text')}
          onUpdate={(patch, coalesceKey) =>
            updateObject(selectedObject.id, patch, coalesceKey)
          }
          onDuplicate={() => duplicateObject(selectedObject.id)}
          onDelete={() => deleteObject(selectedObject.id)}
        />
      ) : selectedObject ? (
        <ImageObjectInspector
          object={selectedObject as ImageEditorObject}
          onUpdate={(patch, coalesceKey) =>
            updateObject(selectedObject.id, patch, coalesceKey)
          }
          onDuplicate={() => duplicateObject(selectedObject.id)}
          onDelete={() => deleteObject(selectedObject.id)}
        />
      ) : recognizedFontInfo ? (
        <FontRecognitionInspector
          info={recognizedFontInfo}
          zoom={zoom}
          customFonts={customFonts}
          customFontNames={customFontNames}
          onUploadFontClick={() => fontInputRef.current?.click()}
          onChangeInfo={(patch) =>
            setRecognizedFontInfo({ ...recognizedFontInfo, ...patch })
          }
          onCopyValue={(label, value) => {
            if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
              void navigator.clipboard.writeText(value).then(() => {
                addToast({
                  kind: 'success',
                  title: `${label} Copied`,
                  message: value.slice(0, 48),
                });
              });
            }
          }}
          onApplyTypeOver={() => {
            typeOverWithRecognizedStyle(recognizedFontInfo);
          }}
          onSaveDefault={() => {
            setDefaultTextStyle({
              fontFamily: recognizedFontInfo.matchedFontFamily,
              fontSize: recognizedFontInfo.fontSizePt,
              fontWeight: recognizedFontInfo.fontWeight,
              fontStyle: recognizedFontInfo.fontStyle,
              color: recognizedFontInfo.textColor,
            });
            addToast({
              kind: 'success',
              title: 'Default Style Saved',
              message: `New text boxes will use ${recognizedFontInfo.matchedFontFamily} · ${recognizedFontInfo.fontSizePt}pt.`,
            });
          }}
          onDismiss={() => setRecognizedFontInfo(null)}
        />
      ) : (
        <div className="p-4 space-y-6">
          <div className="space-y-1">
            <h2 className="text-xs font-semibold text-slate-900 dark:text-white">
              Page & Document Inspector
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Select an object on the canvas, inspect a font, or insert an element below.
            </p>
          </div>

          <div className="rounded-lg border border-slate-200 dark:border-slate-800 p-3 space-y-2 text-xs">
            <div className="flex justify-between">
              <span className="text-slate-500 dark:text-slate-400">Dimensions</span>
              <span className="font-mono font-medium text-slate-800 dark:text-slate-200 tabular-nums">
                {Math.round(pageDims.width)} × {Math.round(pageDims.height)} pt
              </span>
            </div>
            <div className="flex justify-between">
              <span className="text-slate-500 dark:text-slate-400">Rotation</span>
              <span className="font-mono font-medium text-slate-800 dark:text-slate-200 tabular-nums">
                {effectiveRotation}°
              </span>
            </div>
            <div className="flex justify-between">
              <span className="text-slate-500 dark:text-slate-400">
                Edited Elements
              </span>
              <span className="font-mono font-medium text-slate-800 dark:text-slate-200 tabular-nums">
                {currentPageObjects.length}
              </span>
            </div>
          </div>

          {/* Quick Insert Helpers */}
          <div className="space-y-2">
            <h3 className="text-xs font-semibold text-slate-800 dark:text-slate-200">
              Quick Insert on Current Page
            </h3>
            <div className="grid grid-cols-1 gap-2">
              <button
                type="button"
                onClick={() => setActiveTool('erase')}
                className="flex items-center gap-2 px-3 py-2 text-xs font-medium text-rose-800 dark:text-rose-300 bg-rose-50 dark:bg-rose-950/40 hover:bg-rose-100 dark:hover:bg-rose-900/50 border border-rose-200/80 dark:border-rose-800/70 rounded-lg transition-colors cursor-pointer"
              >
                <Eraser className="w-3.5 h-3.5 shrink-0" />
                <span>Remove Text (Eraser)</span>
              </button>
              <button
                type="button"
                onClick={() => setActiveTool('font-recognize')}
                className="flex items-center gap-2 px-3 py-2 text-xs font-medium text-emerald-800 dark:text-emerald-300 bg-emerald-50 dark:bg-emerald-950/40 hover:bg-emerald-100 dark:hover:bg-emerald-900/50 border border-emerald-200/80 dark:border-emerald-800/70 rounded-lg transition-colors cursor-pointer"
              >
                <ScanSearch className="w-3.5 h-3.5 shrink-0" />
                <span>Recognize Font & Colors</span>
              </button>
              <button
                type="button"
                onClick={() =>
                  insertTextAt(
                    48,
                    Math.min(
                      pageDims.height - 80,
                      510 + currentPageObjects.length * 28
                    ),
                    'Sample English Annotation'
                  )
                }
                className="flex items-center gap-2 px-3 py-2 text-xs font-medium text-slate-700 dark:text-slate-200 bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 rounded-lg transition-colors cursor-pointer"
              >
                <Type className="w-3.5 h-3.5 text-blue-600 dark:text-blue-400 shrink-0" />
                <span>Insert English Text Box</span>
              </button>
              <button
                type="button"
                onClick={() =>
                  insertTextAt(
                    48,
                    Math.min(
                      pageDims.height - 60,
                      542 + currentPageObjects.length * 28
                    ),
                    'অনুমোদিত নথি — বাংলা সম্পাদনা'
                  )
                }
                className="flex items-center gap-2 px-3 py-2 text-xs font-medium text-slate-700 dark:text-slate-200 bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 rounded-lg transition-colors cursor-pointer"
              >
                <Languages className="w-3.5 h-3.5 text-blue-600 dark:text-blue-400 shrink-0" />
                <span>Insert Bengali Text (বাংলা)</span>
              </button>
              <button
                type="button"
                onClick={() => setSignatureModalOpen(true)}
                className="flex items-center gap-2 px-3 py-2 text-xs font-medium text-slate-700 dark:text-slate-200 bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 rounded-lg transition-colors cursor-pointer"
              >
                <PenTool className="w-3.5 h-3.5 text-blue-600 dark:text-blue-400 shrink-0" />
                <span>Add Handwritten Signature</span>
              </button>
            </div>
          </div>

          {/* Custom Font Uploader */}
          <div className="space-y-2 pt-3 border-t border-slate-200 dark:border-slate-800">
            <div className="flex items-center justify-between">
              <h3 className="text-xs font-semibold text-slate-800 dark:text-slate-200">
                Font Library
              </h3>
              <button
                type="button"
                onClick={() => fontInputRef.current?.click()}
                className="inline-flex items-center gap-1 text-xs font-semibold text-blue-600 dark:text-blue-400 hover:underline cursor-pointer"
              >
                <Upload className="w-3 h-3" />
                <span>Upload TTF/OTF</span>
              </button>
            </div>
            <p className="text-[11px] text-slate-500 dark:text-slate-400 leading-relaxed">
              Includes <strong className="font-mono tabular-nums">{ENGLISH_FONTS.length}</strong> English fonts,{' '}
              <strong className="font-mono tabular-nums">{BENGALI_WEB_FONTS.length}</strong> Bengali Google/Noto fonts, and{' '}
              <strong className="font-mono tabular-nums">{BENGALI_CLASSIC_FONTS.length}</strong> classic OS Bengali styles (Kalpurush, SolaimanLipi, Nikosh, SutonnyMJ)
              {customFonts.length > 0
                ? `, plus ${customFonts.length} custom font(s).`
                : '.'}
            </p>
          </div>

          {/* Layer list for current page */}
          {currentPageObjects.length > 0 && (
            <div className="space-y-2 pt-3 border-t border-slate-200 dark:border-slate-800">
              <h3 className="text-xs font-semibold text-slate-800 dark:text-slate-200">
                Page Layers ({currentPageObjects.length})
              </h3>
              <div className="space-y-1">
                {currentPageObjects.map((obj) => {
                  const label =
                    obj.type === 'text' || obj.type === 'text-replacement'
                      ? obj.text || '(Removed text)'
                      : obj.type === 'erase'
                      ? obj.originalText
                        ? `Removed: ${obj.originalText}`
                        : 'Removed Text Area'
                      : obj.type === 'signature'
                      ? 'Handwritten Signature'
                      : 'Inserted Image';
                  return (
                    <button
                      key={obj.id}
                      type="button"
                      onClick={() => setSelectedObjectId(obj.id)}
                      className="w-full px-2.5 py-1.5 rounded-md text-left text-xs text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 flex items-center justify-between gap-2 cursor-pointer"
                    >
                      <span className="truncate">{label}</span>
                      <span className="text-[10px] text-slate-400 shrink-0">
                        {obj.type}
                      </span>
                    </button>
                  );
                })}
              </div>
            </div>
          )}
        </div>
      )}
    </aside>
  );
};

interface FontRecognitionInspectorProps {
  info: RecognizedFontInfo;
  zoom: number;
  customFonts: Array<{ id: string; familyName: string; fileName: string; bytes: Uint8Array }>;
  customFontNames: string[];
  onUploadFontClick: () => void;
  onChangeInfo: (patch: Partial<RecognizedFontInfo>) => void;
  onCopyValue: (label: string, value: string) => void;
  onApplyTypeOver: () => void;
  onSaveDefault: () => void;
  onDismiss: () => void;
}

const FontRecognitionInspector: React.FC<FontRecognitionInspectorProps> = ({
  info,
  zoom,
  customFonts,
  customFontNames,
  onUploadFontClick,
  onChangeInfo,
  onCopyValue,
  onApplyTypeOver,
  onSaveDefault,
  onDismiss,
}) => {
  const sourceLabel =
    info.source === 'pdf-metadata'
      ? 'Embedded PDF Font Metadata'
      : info.source === 'pdf-metadata-fallback'
      ? 'Matched Fallback Font'
      : 'Scanned Region Estimate';

  const renderedPxAtZoom = Math.round(info.fontSizePt * zoom * 10) / 10;
  const scriptLabel =
    info.scriptType === 'bengali'
      ? 'Bengali (বাংলা)'
      : info.scriptType === 'mixed'
      ? 'Mixed (EN + BN)'
      : 'English / Latin';

  const previewText =
    info.sampleText ||
    (info.scriptType === 'bengali'
      ? 'নমুনা বাংলা লেখা'
      : 'Sample Preview Text');

  return (
    <div
      data-testid="font-recognition-inspector"
      className="p-4 space-y-4 text-xs"
    >
      <div className="flex items-start justify-between gap-2 border-b border-slate-200 dark:border-slate-800 pb-3">
        <div className="min-w-0">
          <h2 className="text-xs font-semibold text-slate-900 dark:text-white flex items-center gap-1.5">
            <ScanSearch className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400 shrink-0" />
            <span>Font Recognition</span>
          </h2>
          <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
            {sourceLabel} · {scriptLabel}
          </p>
        </div>
        <button
          type="button"
          onClick={onDismiss}
          aria-label="Clear font recognition result"
          className="p-1 rounded text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 cursor-pointer shrink-0"
        >
          <X className="w-4 h-4" />
        </button>
      </div>

      {/* Live Preview Box in Matched Font & Sampled Colors */}
      <div className="space-y-1.5">
        <div className="flex items-center justify-between text-[11px] text-slate-500 dark:text-slate-400">
          <span>Live Match Preview</span>
          {info.sampleText && (
            <button
              type="button"
              onClick={() => onCopyValue('Text', info.sampleText)}
              className="inline-flex items-center gap-1 text-emerald-700 dark:text-emerald-400 hover:underline cursor-pointer"
            >
              <Copy className="w-3 h-3" />
              <span>Copy Text</span>
            </button>
          )}
        </div>
        <div
          style={{
            backgroundColor: info.bgColor || '#FFFFFF',
            color: info.textColor || '#0F172A',
            fontFamily: getCssFontStack(info.matchedFontFamily, customFonts),
            fontWeight: info.fontWeight,
            fontStyle: info.fontStyle,
            fontSize: `${Math.min(26, Math.max(13, info.fontSizePt))}px`,
          }}
          className="rounded-lg border border-slate-200 dark:border-slate-700 px-3 py-3 leading-snug break-words"
        >
          {previewText}
        </div>
      </div>

      {/* Raw Font Identifier & Confidence Note */}
      <div className="rounded-lg bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-800 p-2.5 space-y-1">
        <div className="flex items-center justify-between gap-2">
          <span className="text-[11px] text-slate-500 dark:text-slate-400">
            Detected PDF Font
          </span>
          <span
            className="font-mono text-[11px] font-medium text-slate-800 dark:text-slate-200 truncate max-w-[155px]"
            title={info.rawFontName}
          >
            {info.rawFontName}
          </span>
        </div>
        <p className="text-[11px] text-slate-500 dark:text-slate-400 leading-relaxed">
          {info.confidenceNote}
        </p>
      </div>

      {/* Size Metrics: pt / px (96 DPI) / rendered px @ zoom */}
      <div className="grid grid-cols-3 gap-2 text-center">
        <div className="rounded-lg border border-slate-200 dark:border-slate-800 py-2 px-1">
          <div className="text-[10px] text-slate-500 dark:text-slate-400">
            PDF Size
          </div>
          <div className="font-mono text-xs font-semibold text-slate-900 dark:text-white tabular-nums mt-0.5">
            {info.fontSizePt}pt
          </div>
        </div>
        <div className="rounded-lg border border-slate-200 dark:border-slate-800 py-2 px-1">
          <div className="text-[10px] text-slate-500 dark:text-slate-400">
            CSS (96 DPI)
          </div>
          <div className="font-mono text-xs font-semibold text-slate-900 dark:text-white tabular-nums mt-0.5">
            {info.fontSizePx96}px
          </div>
        </div>
        <div className="rounded-lg border border-slate-200 dark:border-slate-800 py-2 px-1">
          <div className="text-[10px] text-slate-500 dark:text-slate-400">
            @ {Math.round(zoom * 100)}%
          </div>
          <div className="font-mono text-xs font-semibold text-slate-900 dark:text-white tabular-nums mt-0.5">
            {renderedPxAtZoom}px
          </div>
        </div>
      </div>

      {/* Matched Font Family Selector */}
      <div className="space-y-1.5">
        <div className="flex items-center justify-between">
          <label
            htmlFor="rec-font-family"
            className="font-medium text-slate-700 dark:text-slate-300"
          >
            Matched Font Family
          </label>
          <button
            type="button"
            onClick={onUploadFontClick}
            className="inline-flex items-center gap-1 text-[11px] font-semibold text-blue-600 dark:text-blue-400 hover:underline cursor-pointer"
          >
            <Upload className="w-3 h-3" />
            <span>Custom .TTF/.OTF</span>
          </button>
        </div>
        <select
          id="rec-font-family"
          value={info.matchedFontFamily}
          onChange={(e) => onChangeInfo({ matchedFontFamily: e.target.value })}
          className="w-full px-2.5 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100"
        >
          <GroupedFontOptions customFontNames={customFontNames} />
        </select>
      </div>

      {/* Adjustable Size & Weight/Style */}
      <div className="grid grid-cols-2 gap-3">
        <div className="space-y-1">
          <label
            htmlFor="rec-font-size"
            className="block font-medium text-slate-700 dark:text-slate-300"
          >
            Size (pt)
          </label>
          <input
            id="rec-font-size"
            type="number"
            min={6}
            max={144}
            step={0.5}
            value={info.fontSizePt}
            onChange={(e) => {
              const nextPt = Math.max(6, Number(e.target.value) || 12);
              onChangeInfo({
                fontSizePt: nextPt,
                fontSizePx96: ptToPx96(nextPt),
              });
            }}
            className="w-full px-2.5 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 font-mono tabular-nums text-slate-900 dark:text-slate-100"
          />
        </div>

        <div className="space-y-1">
          <span className="block font-medium text-slate-700 dark:text-slate-300">
            Weight / Style
          </span>
          <div className="flex items-center gap-1 p-0.5 rounded-lg bg-slate-100 dark:bg-slate-800">
            <button
              type="button"
              aria-label="Toggle recognized bold"
              aria-pressed={info.fontWeight === 'bold'}
              onClick={() =>
                onChangeInfo({
                  fontWeight: info.fontWeight === 'bold' ? 'normal' : 'bold',
                })
              }
              className={`flex-1 py-1.5 rounded-md flex items-center justify-center cursor-pointer ${
                info.fontWeight === 'bold'
                  ? 'bg-white dark:bg-slate-900 text-emerald-600 dark:text-emerald-400 shadow-xs'
                  : 'text-slate-600 dark:text-slate-300'
              }`}
            >
              <Bold className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              aria-label="Toggle recognized italic"
              aria-pressed={info.fontStyle === 'italic'}
              onClick={() =>
                onChangeInfo({
                  fontStyle: info.fontStyle === 'italic' ? 'normal' : 'italic',
                })
              }
              className={`flex-1 py-1.5 rounded-md flex items-center justify-center cursor-pointer ${
                info.fontStyle === 'italic'
                  ? 'bg-white dark:bg-slate-900 text-emerald-600 dark:text-emerald-400 shadow-xs'
                  : 'text-slate-600 dark:text-slate-300'
              }`}
            >
              <Italic className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>
      </div>

      {/* Sampled Foreground & Background Colors */}
      <div className="grid grid-cols-2 gap-3">
        <div className="space-y-1">
          <span className="block font-medium text-slate-700 dark:text-slate-300">
            Text Color
          </span>
          <div className="flex items-center gap-1.5">
            <input
              type="color"
              value={info.textColor}
              aria-label="Recognized text color"
              onChange={(e) => onChangeInfo({ textColor: e.target.value })}
              className="w-7 h-7 rounded border border-slate-300 dark:border-slate-700 cursor-pointer bg-transparent shrink-0"
            />
            <button
              type="button"
              onClick={() => onCopyValue('Text Color', info.textColor)}
              className="font-mono text-[11px] text-slate-700 dark:text-slate-200 uppercase hover:text-emerald-600 dark:hover:text-emerald-400 cursor-pointer"
              title="Copy text hex color"
            >
              {info.textColor}
            </button>
          </div>
        </div>

        <div className="space-y-1">
          <span className="block font-medium text-slate-700 dark:text-slate-300">
            Background
          </span>
          <div className="flex items-center gap-1.5">
            <input
              type="color"
              value={info.bgColor}
              aria-label="Recognized background color"
              onChange={(e) => onChangeInfo({ bgColor: e.target.value })}
              className="w-7 h-7 rounded border border-slate-300 dark:border-slate-700 cursor-pointer bg-transparent shrink-0"
            />
            <button
              type="button"
              onClick={() => onCopyValue('Background Color', info.bgColor)}
              className="font-mono text-[11px] text-slate-700 dark:text-slate-200 uppercase hover:text-emerald-600 dark:hover:text-emerald-400 cursor-pointer"
              title="Copy background hex color"
            >
              {info.bgColor}
            </button>
          </div>
        </div>
      </div>

      {/* Primary Actions */}
      <div className="space-y-2 pt-2 border-t border-slate-200 dark:border-slate-800">
        <button
          type="button"
          onClick={onApplyTypeOver}
          className="w-full inline-flex items-center justify-center gap-1.5 px-3 py-2 text-xs font-semibold text-white bg-emerald-600 hover:bg-emerald-700 rounded-lg transition-colors cursor-pointer"
        >
          <Check className="w-3.5 h-3.5" />
          <span>Apply & Type Over</span>
        </button>

        <button
          type="button"
          onClick={onSaveDefault}
          className="w-full px-3 py-1.5 text-xs font-medium text-slate-700 dark:text-slate-200 bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 rounded-lg transition-colors cursor-pointer"
        >
          Save as Default Style
        </button>
      </div>
    </div>
  );
};

interface TextObjectInspectorProps {
  object: TextEditorObject;
  customFontNames: string[];
  onUploadFontClick: () => void;
  onUpdate: (patch: Partial<TextEditorObject>, coalesceKey?: string) => void;
  onDuplicate: () => void;
  onDelete: () => void;
}

const TextObjectInspector: React.FC<TextObjectInspectorProps> = ({
  object,
  customFontNames,
  onUploadFontClick,
  onUpdate,
  onDuplicate,
  onDelete,
}) => {
  const hasBengali = containsBengali(object.text);
  const selectedFontMeta = getFontOption(object.fontFamily);
  const usesHarfBuzzExport =
    hasBengali || selectedFontMeta?.supportsBengali || selectedFontMeta?.webOnly;

  return (
    <div className="p-4 space-y-4 text-xs">
      <div className="flex items-center justify-between border-b border-slate-200 dark:border-slate-800 pb-3">
        <div>
          <h2 className="text-xs font-semibold text-slate-900 dark:text-white">
            {object.type === 'text-replacement'
              ? 'Existing Text Replacement'
              : 'Overlay Text Properties'}
          </h2>
          <p className="text-[11px] text-slate-500 dark:text-slate-400">
            {object.isOcrDerived
              ? 'Recognized via OCR · Editable'
              : object.type === 'text-replacement'
              ? 'Covers original region & embeds replacement'
              : 'Vector PDF text element'}
          </p>
        </div>

        <div className="flex items-center gap-1">
          <button
            type="button"
            onClick={onDuplicate}
            aria-label="Duplicate text object"
            title="Duplicate"
            className="p-1.5 rounded-md text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
          >
            <Copy className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            onClick={onDelete}
            aria-label={
              object.type === 'text-replacement'
                ? 'Restore original PDF text'
                : 'Delete text object'
            }
            title={
              object.type === 'text-replacement'
                ? 'Restore Original PDF Text'
                : 'Delete Object'
            }
            className="p-1.5 rounded-md text-red-600 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/30 cursor-pointer"
          >
            {object.type === 'text-replacement' ? (
              <RotateCcw className="w-3.5 h-3.5" />
            ) : (
              <Trash2 className="w-3.5 h-3.5" />
            )}
          </button>
        </div>
      </div>

      {/* Text Content Editor */}
      <div className="space-y-1.5">
        <label
          htmlFor="prop-text-content"
          className="block font-medium text-slate-700 dark:text-slate-300"
        >
          Text Content
        </label>
        <textarea
          id="prop-text-content"
          rows={3}
          value={object.text}
          onChange={(e) => onUpdate({ text: e.target.value }, 'panel-text')}
          placeholder="Enter English or বাংলা text..."
          className="w-full px-2.5 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-blue-600"
        />
        {usesHarfBuzzExport && (
          <p className="text-[11px] text-blue-600 dark:text-blue-400 leading-snug">
            {hasBengali
              ? 'Bengali script detected — exported with 288 DPI native HarfBuzz shaping so conjuncts and vowel marks render accurately.'
              : 'Web/local font selected — exported with 288 DPI native HarfBuzz shaping for faithful glyph fidelity.'}
          </p>
        )}
      </div>

      {/* Font Family + Custom Font Upload */}
      <div className="space-y-1.5">
        <div className="flex items-center justify-between">
          <label
            htmlFor="prop-font-family"
            className="font-medium text-slate-700 dark:text-slate-300"
          >
            Font Family
          </label>
          <button
            type="button"
            onClick={onUploadFontClick}
            className="inline-flex items-center gap-1 text-[11px] font-semibold text-blue-600 dark:text-blue-400 hover:underline cursor-pointer"
          >
            <Upload className="w-3 h-3" />
            <span>Custom .TTF/.OTF</span>
          </button>
        </div>
        <select
          id="prop-font-family"
          value={object.fontFamily}
          onChange={(e) => onUpdate({ fontFamily: e.target.value })}
          className="w-full px-2.5 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100"
        >
          <GroupedFontOptions customFontNames={customFontNames} />
        </select>
      </div>

      {/* Font Size & Weight/Style/Underline */}
      <div className="grid grid-cols-2 gap-3">
        <div className="space-y-1">
          <div className="flex items-center justify-between gap-1">
            <label
              htmlFor="prop-font-size"
              className="font-medium text-slate-700 dark:text-slate-300"
            >
              Size (pt)
            </label>
            <span className="font-mono text-[10px] text-slate-500 dark:text-slate-400 tabular-nums">
              {ptToPx96(object.fontSize)}px
            </span>
          </div>
          <input
            id="prop-font-size"
            type="number"
            min={6}
            max={144}
            step={0.5}
            value={object.fontSize}
            onChange={(e) =>
              onUpdate(
                { fontSize: Math.max(6, Number(e.target.value) || 12) },
                'font-size'
              )
            }
            className="w-full px-2.5 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 font-mono tabular-nums text-slate-900 dark:text-slate-100"
          />
        </div>

        <div className="space-y-1">
          <span className="block font-medium text-slate-700 dark:text-slate-300">
            Style
          </span>
          <div className="flex items-center gap-1 p-0.5 rounded-lg bg-slate-100 dark:bg-slate-800">
            <button
              type="button"
              aria-label="Bold"
              aria-pressed={object.fontWeight === 'bold'}
              onClick={() =>
                onUpdate({
                  fontWeight: object.fontWeight === 'bold' ? 'normal' : 'bold',
                })
              }
              className={`flex-1 py-1.5 rounded-md flex items-center justify-center cursor-pointer ${
                object.fontWeight === 'bold'
                  ? 'bg-white dark:bg-slate-900 text-blue-600 dark:text-blue-400 shadow-xs'
                  : 'text-slate-600 dark:text-slate-300'
              }`}
            >
              <Bold className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              aria-label="Italic"
              aria-pressed={object.fontStyle === 'italic'}
              onClick={() =>
                onUpdate({
                  fontStyle:
                    object.fontStyle === 'italic' ? 'normal' : 'italic',
                })
              }
              className={`flex-1 py-1.5 rounded-md flex items-center justify-center cursor-pointer ${
                object.fontStyle === 'italic'
                  ? 'bg-white dark:bg-slate-900 text-blue-600 dark:text-blue-400 shadow-xs'
                  : 'text-slate-600 dark:text-slate-300'
              }`}
            >
              <Italic className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              aria-label="Underline"
              aria-pressed={object.underline}
              onClick={() => onUpdate({ underline: !object.underline })}
              className={`flex-1 py-1.5 rounded-md flex items-center justify-center cursor-pointer ${
                object.underline
                  ? 'bg-white dark:bg-slate-900 text-blue-600 dark:text-blue-400 shadow-xs'
                  : 'text-slate-600 dark:text-slate-300'
              }`}
            >
              <Underline className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>
      </div>

      {/* Alignment */}
      <div className="space-y-1">
        <span className="block font-medium text-slate-700 dark:text-slate-300">
          Alignment
        </span>
        <div className="grid grid-cols-3 gap-1 p-0.5 rounded-lg bg-slate-100 dark:bg-slate-800">
          {(
            [
              { val: 'left', icon: AlignLeft, label: 'Align Left' },
              { val: 'center', icon: AlignCenter, label: 'Align Center' },
              { val: 'right', icon: AlignRight, label: 'Align Right' },
            ] as const
          ).map(({ val, icon: Icon, label }) => (
            <button
              key={val}
              type="button"
              aria-label={label}
              aria-pressed={object.textAlign === val}
              onClick={() => onUpdate({ textAlign: val })}
              className={`py-1.5 rounded-md flex items-center justify-center cursor-pointer ${
                object.textAlign === val
                  ? 'bg-white dark:bg-slate-900 text-blue-600 dark:text-blue-400 shadow-xs'
                  : 'text-slate-600 dark:text-slate-300'
              }`}
            >
              <Icon className="w-3.5 h-3.5" />
            </button>
          ))}
        </div>
      </div>

      {/* Text Color & Background Color */}
      <div className="grid grid-cols-2 gap-3">
        <div className="space-y-1">
          <label
            htmlFor="prop-text-color"
            className="block font-medium text-slate-700 dark:text-slate-300"
          >
            Text Color
          </label>
          <div className="flex items-center gap-2">
            <input
              id="prop-text-color"
              type="color"
              value={object.color}
              onChange={(e) => onUpdate({ color: e.target.value }, 'text-color')}
              className="w-8 h-8 rounded border border-slate-300 dark:border-slate-700 cursor-pointer bg-transparent shrink-0"
            />
            <span className="font-mono text-[11px] text-slate-600 dark:text-slate-300 uppercase">
              {object.color}
            </span>
          </div>
        </div>

        <div className="space-y-1">
          <div className="flex items-center justify-between">
            <label
              htmlFor="prop-bg-color"
              className="font-medium text-slate-700 dark:text-slate-300"
            >
              Background
            </label>
            <button
              type="button"
              onClick={() =>
                onUpdate({
                  backgroundColor:
                    object.backgroundColor === 'transparent'
                      ? '#FEF08A'
                      : 'transparent',
                })
              }
              className="text-[10px] text-blue-600 dark:text-blue-400 hover:underline cursor-pointer"
            >
              {object.backgroundColor === 'transparent' ? 'Add Fill' : 'Clear'}
            </button>
          </div>
          {object.backgroundColor === 'transparent' ? (
            <div className="h-8 px-2.5 rounded border border-dashed border-slate-300 dark:border-slate-700 flex items-center text-[11px] text-slate-400">
              Transparent
            </div>
          ) : (
            <div className="flex items-center gap-2">
              <input
                id="prop-bg-color"
                type="color"
                value={object.backgroundColor}
                onChange={(e) =>
                  onUpdate({ backgroundColor: e.target.value }, 'bg-color')
                }
                className="w-8 h-8 rounded border border-slate-300 dark:border-slate-700 cursor-pointer bg-transparent shrink-0"
              />
              <span className="font-mono text-[11px] text-slate-600 dark:text-slate-300 uppercase">
                {object.backgroundColor}
              </span>
            </div>
          )}
        </div>
      </div>

      {/* Opacity & Rotation */}
      <div className="grid grid-cols-2 gap-3">
        <div className="space-y-1">
          <div className="flex justify-between">
            <label
              htmlFor="prop-text-opacity"
              className="font-medium text-slate-700 dark:text-slate-300"
            >
              Opacity
            </label>
            <span className="font-mono tabular-nums text-slate-500">
              {Math.round(object.opacity * 100)}%
            </span>
          </div>
          <input
            id="prop-text-opacity"
            type="range"
            min={0.1}
            max={1}
            step={0.05}
            value={object.opacity}
            onChange={(e) =>
              onUpdate({ opacity: Number(e.target.value) }, 'opacity')
            }
            className="w-full accent-blue-600"
          />
        </div>

        <div className="space-y-1">
          <label
            htmlFor="prop-text-rotation"
            className="block font-medium text-slate-700 dark:text-slate-300"
          >
            Rotation (°)
          </label>
          <input
            id="prop-text-rotation"
            type="number"
            min={-180}
            max={360}
            step={5}
            value={object.rotation}
            onChange={(e) =>
              onUpdate({ rotation: Number(e.target.value) || 0 }, 'rotation')
            }
            className="w-full px-2 py-1 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 font-mono tabular-nums text-slate-900 dark:text-slate-100"
          />
        </div>
      </div>

      {/* Position X/Y & Width/Height */}
      <div className="pt-2 border-t border-slate-200 dark:border-slate-800 space-y-2">
        <span className="block font-medium text-slate-700 dark:text-slate-300">
          Geometry (PDF Points)
        </span>
        <div className="grid grid-cols-2 gap-2.5">
          <label className="space-y-1">
            <span className="text-[11px] text-slate-500">Position X</span>
            <input
              type="number"
              value={Math.round(object.x)}
              onChange={(e) =>
                onUpdate({ x: Number(e.target.value) || 0 }, 'pos-x')
              }
              className="w-full px-2 py-1 rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 font-mono tabular-nums"
            />
          </label>
          <label className="space-y-1">
            <span className="text-[11px] text-slate-500">Position Y</span>
            <input
              type="number"
              value={Math.round(object.y)}
              onChange={(e) =>
                onUpdate({ y: Number(e.target.value) || 0 }, 'pos-y')
              }
              className="w-full px-2 py-1 rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 font-mono tabular-nums"
            />
          </label>
          <label className="space-y-1">
            <span className="text-[11px] text-slate-500">Width</span>
            <input
              type="number"
              min={24}
              value={Math.round(object.width)}
              onChange={(e) =>
                onUpdate(
                  { width: Math.max(24, Number(e.target.value) || 40) },
                  'width'
                )
              }
              className="w-full px-2 py-1 rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 font-mono tabular-nums"
            />
          </label>
          <label className="space-y-1">
            <span className="text-[11px] text-slate-500">Height</span>
            <input
              type="number"
              min={10}
              value={Math.round(object.height)}
              onChange={(e) =>
                onUpdate(
                  { height: Math.max(10, Number(e.target.value) || 16) },
                  'height'
                )
              }
              className="w-full px-2 py-1 rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 font-mono tabular-nums"
            />
          </label>
        </div>
      </div>

      {object.type === 'text-replacement' && object.originalText && (
        <div className="p-2.5 rounded-lg bg-slate-50 dark:bg-slate-800/70 border border-slate-200 dark:border-slate-700 space-y-2">
          <div className="flex items-center justify-between">
            <span className="text-[11px] font-semibold text-slate-700 dark:text-slate-200">
              Original PDF Text
            </span>
            {object.coverRect && (
              <input
                type="color"
                value={object.coverRect.color}
                aria-label="Replacement mask color"
                title="Adjust mask background color"
                onChange={(e) =>
                  onUpdate(
                    {
                      coverRect: {
                        ...object.coverRect!,
                        color: e.target.value,
                      },
                    },
                    'cover-color'
                  )
                }
                className="w-5 h-5 rounded border border-slate-300 dark:border-slate-600 cursor-pointer"
              />
            )}
          </div>
          <p className="text-[11px] text-slate-500 dark:text-slate-400 break-words">
            “{object.originalText}”
          </p>
          {object.coverRect && (
            <div className="space-y-1 pt-1 border-t border-slate-200/70 dark:border-slate-700/70">
              <div className="flex justify-between text-[11px] text-slate-600 dark:text-slate-300">
                <label htmlFor="prop-cover-opacity">Mask Opacity</label>
                <span className="font-mono tabular-nums">
                  {Math.round((object.coverRect.opacity ?? 1) * 100)}%
                </span>
              </div>
              <input
                id="prop-cover-opacity"
                type="range"
                min={0}
                max={1}
                step={0.05}
                value={object.coverRect.opacity ?? 1}
                onChange={(e) =>
                  onUpdate(
                    {
                      coverRect: {
                        ...object.coverRect!,
                        opacity: Number(e.target.value),
                      },
                    },
                    'cover-opacity'
                  )
                }
                className="w-full accent-blue-600"
              />
            </div>
          )}
        </div>
      )}
    </div>
  );
};

interface ImageObjectInspectorProps {
  object: ImageEditorObject;
  onUpdate: (patch: Partial<ImageEditorObject>, coalesceKey?: string) => void;
  onDuplicate: () => void;
  onDelete: () => void;
}

const ImageObjectInspector: React.FC<ImageObjectInspectorProps> = ({
  object,
  onUpdate,
  onDuplicate,
  onDelete,
}) => {
  return (
    <div className="p-4 space-y-4 text-xs">
      <div className="flex items-center justify-between border-b border-slate-200 dark:border-slate-800 pb-3">
        <div>
          <h2 className="text-xs font-semibold text-slate-900 dark:text-white">
            {object.type === 'signature'
              ? 'Signature Properties'
              : 'Image Properties'}
          </h2>
          <p className="text-[11px] text-slate-500 dark:text-slate-400 font-mono tabular-nums">
            Source: {object.naturalWidth} × {object.naturalHeight} px
          </p>
        </div>
        <div className="flex items-center gap-1">
          <button
            type="button"
            onClick={onDuplicate}
            aria-label="Duplicate image object"
            className="p-1.5 rounded-md text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
          >
            <Copy className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            onClick={onDelete}
            aria-label="Delete image object"
            className="p-1.5 rounded-md text-red-600 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/30 cursor-pointer"
          >
            <Trash2 className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>

      <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 p-3 flex items-center justify-center h-28 overflow-hidden">
        <img
          src={object.src}
          alt={object.type === 'signature' ? 'Signature preview' : 'Inserted image preview'}
          referrerPolicy="no-referrer"
          className="max-h-full max-w-full object-contain"
        />
      </div>

      <div className="grid grid-cols-2 gap-2.5">
        <label className="space-y-1">
          <span className="text-[11px] font-medium text-slate-700 dark:text-slate-300">
            Width (pt)
          </span>
          <input
            type="number"
            min={16}
            value={Math.round(object.width)}
            onChange={(e) =>
              onUpdate(
                { width: Math.max(16, Number(e.target.value) || 24) },
                'img-w'
              )
            }
            className="w-full px-2 py-1.5 rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 font-mono tabular-nums"
          />
        </label>
        <label className="space-y-1">
          <span className="text-[11px] font-medium text-slate-700 dark:text-slate-300">
            Height (pt)
          </span>
          <input
            type="number"
            min={16}
            value={Math.round(object.height)}
            onChange={(e) =>
              onUpdate(
                { height: Math.max(16, Number(e.target.value) || 24) },
                'img-h'
              )
            }
            className="w-full px-2 py-1.5 rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 font-mono tabular-nums"
          />
        </label>
        <label className="space-y-1">
          <span className="text-[11px] font-medium text-slate-700 dark:text-slate-300">
            Position X (pt)
          </span>
          <input
            type="number"
            value={Math.round(object.x)}
            onChange={(e) =>
              onUpdate({ x: Number(e.target.value) || 0 }, 'img-x')
            }
            className="w-full px-2 py-1.5 rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 font-mono tabular-nums"
          />
        </label>
        <label className="space-y-1">
          <span className="text-[11px] font-medium text-slate-700 dark:text-slate-300">
            Position Y (pt)
          </span>
          <input
            type="number"
            value={Math.round(object.y)}
            onChange={(e) =>
              onUpdate({ y: Number(e.target.value) || 0 }, 'img-y')
            }
            className="w-full px-2 py-1.5 rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 font-mono tabular-nums"
          />
        </label>
      </div>

      <div className="space-y-1">
        <label
          htmlFor="prop-img-rotation"
          className="block font-medium text-slate-700 dark:text-slate-300"
        >
          Rotation (°)
        </label>
        <input
          id="prop-img-rotation"
          type="number"
          min={-180}
          max={360}
          step={5}
          value={object.rotation}
          onChange={(e) =>
            onUpdate({ rotation: Number(e.target.value) || 0 }, 'img-rot')
          }
          className="w-full px-2.5 py-1.5 rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 font-mono tabular-nums"
        />
      </div>

      <div className="space-y-1">
        <div className="flex justify-between">
          <label
            htmlFor="prop-img-opacity"
            className="font-medium text-slate-700 dark:text-slate-300"
          >
            Opacity / Transparency
          </label>
          <span className="font-mono tabular-nums text-slate-500">
            {Math.round(object.opacity * 100)}%
          </span>
        </div>
        <input
          id="prop-img-opacity"
          type="range"
          min={0.1}
          max={1}
          step={0.05}
          value={object.opacity}
          onChange={(e) =>
            onUpdate({ opacity: Number(e.target.value) }, 'img-opacity')
          }
          className="w-full accent-blue-600"
        />
      </div>
    </div>
  );
};

interface EraseObjectInspectorProps {
  object: EraseEditorObject;
  onAddTextHere: () => void;
  onUpdate: (patch: Partial<EraseEditorObject>, coalesceKey?: string) => void;
  onDuplicate: () => void;
  onDelete: () => void;
}

const EraseObjectInspector: React.FC<EraseObjectInspectorProps> = ({
  object,
  onAddTextHere,
  onUpdate,
  onDuplicate,
  onDelete,
}) => {
  return (
    <div className="p-4 space-y-4 text-xs">
      <div className="flex items-center justify-between border-b border-slate-200 dark:border-slate-800 pb-3">
        <div className="flex items-center gap-2 min-w-0">
          <Eraser className="w-4 h-4 text-rose-600 dark:text-rose-400 shrink-0" />
          <div className="min-w-0">
            <h2 className="text-xs font-semibold text-slate-900 dark:text-white">
              Removed Text Area
            </h2>
            <p className="text-[11px] text-slate-500 dark:text-slate-400">
              Non-destructive erase mask
            </p>
          </div>
        </div>
        <div className="flex items-center gap-1 shrink-0">
          <button
            type="button"
            onClick={onDuplicate}
            aria-label="Duplicate erase mask"
            title="Duplicate mask"
            className="p-1.5 rounded-md text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
          >
            <Copy className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            onClick={onDelete}
            aria-label="Restore original text"
            title="Delete mask to restore original text"
            className="p-1.5 rounded-md text-red-600 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/30 cursor-pointer"
          >
            <Trash2 className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>

      <button
        type="button"
        onClick={onAddTextHere}
        className="w-full inline-flex items-center justify-center gap-2 px-3 py-2.5 text-xs font-semibold text-white bg-blue-600 hover:bg-blue-700 rounded-lg transition-colors cursor-pointer"
      >
        <Type className="w-4 h-4 shrink-0" />
        <span>Add Text Here</span>
      </button>

      <p className="text-[11px] text-slate-500 dark:text-slate-400 leading-relaxed">
        Tip: You can also double-click this erased area or pick <strong>Text Tool</strong> and click right inside it to type new text on top.
      </p>

      {object.originalText && (
        <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 p-2.5 space-y-1">
          <span className="text-[11px] font-medium text-slate-600 dark:text-slate-300 block">
            Original Hidden Text
          </span>
          <p className="text-[11px] text-slate-500 dark:text-slate-400 break-words">
            “{object.originalText}”
          </p>
        </div>
      )}

      <div className="space-y-1.5">
        <div className="flex items-center justify-between">
          <label
            htmlFor="prop-erase-color"
            className="font-medium text-slate-700 dark:text-slate-300"
          >
            Mask Color
          </label>
          <button
            type="button"
            onClick={() => onUpdate({ color: '#FFFFFF' }, 'erase-color')}
            className="text-[11px] font-medium text-blue-600 dark:text-blue-400 hover:underline cursor-pointer"
          >
            Match White
          </button>
        </div>
        <div className="flex items-center gap-2">
          <input
            id="prop-erase-color"
            type="color"
            value={object.color || '#FFFFFF'}
            onChange={(e) => onUpdate({ color: e.target.value }, 'erase-color')}
            className="w-9 h-8 rounded border border-slate-300 dark:border-slate-700 cursor-pointer shrink-0 bg-transparent"
          />
          <input
            type="text"
            aria-label="Mask hex color"
            value={object.color || '#FFFFFF'}
            onChange={(e) => onUpdate({ color: e.target.value }, 'erase-color')}
            className="flex-1 px-2.5 py-1.5 rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-800 dark:text-slate-100 font-mono uppercase tabular-nums"
          />
        </div>
      </div>

      <div className="space-y-1">
        <div className="flex justify-between">
          <label
            htmlFor="prop-erase-opacity"
            className="font-medium text-slate-700 dark:text-slate-300"
          >
            Mask Opacity
          </label>
          <span className="font-mono tabular-nums text-slate-500 dark:text-slate-400">
            {Math.round((object.opacity ?? 1) * 100)}%
          </span>
        </div>
        <input
          id="prop-erase-opacity"
          type="range"
          min={0.1}
          max={1}
          step={0.05}
          value={object.opacity ?? 1}
          onChange={(e) =>
            onUpdate({ opacity: Number(e.target.value) }, 'erase-opacity')
          }
          className="w-full accent-rose-600"
        />
        <p className="text-[11px] text-slate-500 dark:text-slate-400">
          Lower opacity slightly to blend over textured or watermarked backgrounds.
        </p>
      </div>

      <div className="grid grid-cols-2 gap-2.5">
        <label className="space-y-1">
          <span className="text-[11px] font-medium text-slate-700 dark:text-slate-300">
            Position X (pt)
          </span>
          <input
            type="number"
            value={Math.round(object.x)}
            onChange={(e) =>
              onUpdate({ x: Math.max(0, Number(e.target.value) || 0) }, 'erase-x')
            }
            className="w-full px-2 py-1.5 rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-800 dark:text-slate-100 font-mono tabular-nums"
          />
        </label>
        <label className="space-y-1">
          <span className="text-[11px] font-medium text-slate-700 dark:text-slate-300">
            Position Y (pt)
          </span>
          <input
            type="number"
            value={Math.round(object.y)}
            onChange={(e) =>
              onUpdate({ y: Math.max(0, Number(e.target.value) || 0) }, 'erase-y')
            }
            className="w-full px-2 py-1.5 rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-800 dark:text-slate-100 font-mono tabular-nums"
          />
        </label>
        <label className="space-y-1">
          <span className="text-[11px] font-medium text-slate-700 dark:text-slate-300">
            Width (pt)
          </span>
          <input
            type="number"
            min={8}
            value={Math.round(object.width)}
            onChange={(e) =>
              onUpdate(
                { width: Math.max(8, Number(e.target.value) || 8) },
                'erase-w'
              )
            }
            className="w-full px-2 py-1.5 rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-800 dark:text-slate-100 font-mono tabular-nums"
          />
        </label>
        <label className="space-y-1">
          <span className="text-[11px] font-medium text-slate-700 dark:text-slate-300">
            Height (pt)
          </span>
          <input
            type="number"
            min={6}
            value={Math.round(object.height)}
            onChange={(e) =>
              onUpdate(
                { height: Math.max(6, Number(e.target.value) || 6) },
                'erase-h'
              )
            }
            className="w-full px-2 py-1.5 rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-800 dark:text-slate-100 font-mono tabular-nums"
          />
        </label>
      </div>

      <button
        type="button"
        onClick={onDelete}
        className="w-full inline-flex items-center justify-center gap-1.5 px-3 py-2 text-xs font-medium text-rose-700 dark:text-rose-300 border border-rose-200 dark:border-rose-800/70 hover:bg-rose-50 dark:hover:bg-rose-950/40 rounded-lg transition-colors cursor-pointer"
      >
        <RotateCcw className="w-3.5 h-3.5 shrink-0" />
        <span>Restore Original Text</span>
      </button>
    </div>
  );
};
