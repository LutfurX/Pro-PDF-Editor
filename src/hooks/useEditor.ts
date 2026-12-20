import { useCallback, useMemo } from 'react';
import {
  createOverlayTextObject,
  createReplacementFromExtractedItem,
  normalizeImageFileToObject,
  type ReplacementStyleOptions,
} from '../services/pdfEditor';
import { useEditorStore } from '../store/editorStore';
import type { ExtractedTextItem, RecognizedFontInfo } from '../types/pdf';
import { getPageDisplayDimensions } from '../utils/coordinateConverter';

export interface TextStyleOverride {
  fontFamily?: string;
  fontSize?: number;
  fontWeight?: 'normal' | 'bold';
  fontStyle?: 'normal' | 'italic';
  color?: string;
  width?: number;
}

/**
 * Hook providing high-level object creation and active selection helpers for the current PDF page.
 */
export function useEditor() {
  const pages = useEditorStore((s) => s.pages);
  const currentPageIndex = useEditorStore((s) => s.currentPageIndex);
  const objectsByPage = useEditorStore((s) => s.objectsByPage);
  const selectedObjectId = useEditorStore((s) => s.selectedObjectId);
  const customFonts = useEditorStore((s) => s.customFonts);
  const defaultTextStyle = useEditorStore((s) => s.defaultTextStyle);
  const addObject = useEditorStore((s) => s.addObject);
  const updateObject = useEditorStore((s) => s.updateObject);
  const deleteObject = useEditorStore((s) => s.deleteObject);
  const duplicateObject = useEditorStore((s) => s.duplicateObject);
  const setActiveTool = useEditorStore((s) => s.setActiveTool);
  const addToast = useEditorStore((s) => s.addToast);

  const currentPage = pages[currentPageIndex] ?? null;

  const currentPageObjects = useMemo(() => {
    if (!currentPage) return [];
    return objectsByPage[currentPage.id] || [];
  }, [currentPage, objectsByPage]);

  const selectedObject = useMemo(() => {
    if (!selectedObjectId) return null;
    return currentPageObjects.find((o) => o.id === selectedObjectId) ?? null;
  }, [currentPageObjects, selectedObjectId]);

  const insertTextAt = useCallback(
    (
      x: number,
      y: number,
      initialText = 'Double-click or edit in panel',
      styleOverride?: TextStyleOverride
    ) => {
      if (!currentPage) return null;
      const obj = createOverlayTextObject({
        pageId: currentPage.id,
        x,
        y,
        text: initialText,
        fontFamily: styleOverride?.fontFamily ?? defaultTextStyle?.fontFamily,
        fontSize: styleOverride?.fontSize ?? defaultTextStyle?.fontSize,
        fontWeight: styleOverride?.fontWeight ?? defaultTextStyle?.fontWeight,
        fontStyle: styleOverride?.fontStyle ?? defaultTextStyle?.fontStyle,
        color: styleOverride?.color ?? defaultTextStyle?.color,
        width: styleOverride?.width,
        customFonts,
      });
      addObject(obj);
      setActiveTool('select');
      return obj;
    },
    [currentPage, customFonts, defaultTextStyle, addObject, setActiveTool]
  );

  const typeOverWithRecognizedStyle = useCallback(
    (info: RecognizedFontInfo, customText?: string) => {
      if (!currentPage) return null;
      const targetX = info.region ? info.region.x : 48;
      const targetY = info.region
        ? info.region.y + info.region.height + 6
        : 120;
      const text =
        customText !== undefined && customText.length > 0
          ? customText
          : info.sampleText || 'Type here';

      const obj = createOverlayTextObject({
        pageId: currentPage.id,
        x: targetX,
        y: targetY,
        text,
        fontFamily: info.matchedFontFamily,
        fontSize: info.fontSizePt,
        fontWeight: info.fontWeight,
        fontStyle: info.fontStyle,
        color: info.textColor || '#0F172A',
        width: info.region ? Math.max(120, info.region.width + 18) : 220,
        customFonts,
      });
      addObject(obj);
      setActiveTool('select');
      addToast({
        kind: 'success',
        title: 'Matched Text Box Created',
        message: `Added editable box using ${obj.fontFamily} · ${obj.fontSize}pt.`,
      });
      return obj;
    },
    [currentPage, customFonts, addObject, setActiveTool, addToast]
  );

  const commitExtractedTextReplacement = useCallback(
    (
      item: ExtractedTextItem,
      replacementText: string,
      sampledBgColor?: string,
      options?: ReplacementStyleOptions
    ) => {
      const repObj = createReplacementFromExtractedItem(
        item,
        replacementText,
        sampledBgColor,
        customFonts,
        options
      );
      addObject(repObj);
      if (item.isUnsupportedFont) {
        addToast({
          kind: 'info',
          title: 'Fallback Font Applied',
          message: `Original embedded font "${item.rawFontName}" was mapped to "${repObj.fontFamily}" for editing.`,
        });
      }
      return repObj;
    },
    [customFonts, addObject, addToast]
  );

  const insertImageFile = useCallback(
    async (file: File, objectType: 'image' | 'signature' = 'image') => {
      if (!currentPage) return null;
      try {
        const dims = getPageDisplayDimensions(currentPage);
        const imgObj = await normalizeImageFileToObject({
          file,
          pageId: currentPage.id,
          objectType,
          pageWidth: dims.width,
          pageHeight: dims.height,
        });
        addObject(imgObj);
        setActiveTool('select');
        addToast({
          kind: 'success',
          title: objectType === 'signature' ? 'Signature Added' : 'Image Added',
          message: 'Drag or use corner handles to position and resize.',
        });
        return imgObj;
      } catch (err: unknown) {
        addToast({
          kind: 'error',
          title: 'Image Upload Error',
          message:
            (err as { message?: string })?.message ||
            'Failed to load image file.',
        });
        return null;
      }
    },
    [currentPage, addObject, setActiveTool, addToast]
  );

  return {
    currentPage,
    currentPageObjects,
    selectedObject,
    insertTextAt,
    typeOverWithRecognizedStyle,
    commitExtractedTextReplacement,
    insertImageFile,
    updateObject,
    deleteObject,
    duplicateObject,
  };
}
