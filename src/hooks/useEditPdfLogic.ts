import { useEffect, useMemo, useRef, useState, type ChangeEvent } from 'react';

import type { LoadedPdf } from '../components/pages';

import { unsupportedChars } from '../lib/ops';
import { baseName, download, formatBytes } from '../lib/pdf';
import {
  buildDocxFromDocument,
  buildPdfFromDocument,
  extractDocumentPages,
  type DocBlock,
  type DocPage,
} from '../lib/pdfEdit';

export type EditorMode = 'in-place' | 'document';

export interface SignatureResult {
  png: Uint8Array;
  url: string;
  aspect: number;
}

let nextDocBlockId = 1;

export const readImageAsPng = async (
  file: File,
): Promise<{ png: Uint8Array; url: string; width: number; height: number }> => {
  const bitmap = await createImageBitmap(file);
  const canvas = document.createElement('canvas');
  canvas.width = bitmap.width;
  canvas.height = bitmap.height;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Could not process image canvas.');

  ctx.drawImage(bitmap, 0, 0);
  const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/png'));
  if (!blob) throw new Error('Could not encode PNG image.');

  return {
    png: new Uint8Array(await blob.arrayBuffer()),
    url: URL.createObjectURL(blob),
    width: bitmap.width,
    height: bitmap.height,
  };
};

export const trimCanvasToPng = async (source: HTMLCanvasElement): Promise<SignatureResult | null> => {
  const ctx = source.getContext('2d');
  if (!ctx || source.width === 0 || source.height === 0) return null;

  const { width, height } = source;
  const pixels = ctx.getImageData(0, 0, width, height).data;
  const colIndices = Array.from({ length: width }, (_, index) => index);
  const reversedCols = [...colIndices].reverse();
  const rowIndices = Array.from({ length: height }, (_, index) => index);

  const bounds = rowIndices.reduce(
    (acc, y) => {
      const rowOffset = y * width * 4;
      const firstX = colIndices.find((x) => pixels[rowOffset + x * 4 + 3] > 8);
      if (firstX === undefined) return acc;

      const lastX = reversedCols.find((x) => pixels[rowOffset + x * 4 + 3] > 8) ?? firstX;
      return {
        minX: Math.min(acc.minX, firstX),
        maxX: Math.max(acc.maxX, lastX),
        minY: Math.min(acc.minY, y),
        maxY: Math.max(acc.maxY, y),
      };
    },
    { minX: width, maxX: -1, minY: height, maxY: -1 },
  );

  if (bounds.maxX < 0) return null;

  const pad = 6;
  const cropW = bounds.maxX - bounds.minX + 1 + pad * 2;
  const cropH = bounds.maxY - bounds.minY + 1 + pad * 2;
  const out = document.createElement('canvas');
  out.width = cropW;
  out.height = cropH;
  const outCtx = out.getContext('2d');
  if (!outCtx) return null;

  outCtx.drawImage(source, bounds.minX - pad, bounds.minY - pad, cropW, cropH, 0, 0, cropW, cropH);
  const blob = await new Promise<Blob | null>((resolve) => out.toBlob(resolve, 'image/png'));
  if (!blob) return null;

  return {
    png: new Uint8Array(await blob.arrayBuffer()),
    url: URL.createObjectURL(blob),
    aspect: cropH / cropW,
  };
};

export const renderTypedSignature = async (
  name: string,
  inkHex: string,
): Promise<SignatureResult | null> => {
  const trimmed = name.trim();
  if (!trimmed) return null;

  await document.fonts.load('italic 200px "Instrument Serif"');
  const canvas = document.createElement('canvas');
  canvas.width = 1400;
  canvas.height = 360;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;

  ctx.fillStyle = inkHex;
  ctx.font = 'italic 200px "Instrument Serif", Georgia, serif';
  ctx.textBaseline = 'middle';
  ctx.fillText(trimmed, 30, 180, 1340);
  return trimCanvasToPng(canvas);
};

export function useDocumentEditorLogic(
  pdf: LoadedPdf,
  onDone: (detail: string) => void,
  onError: (message?: string) => void,
) {
  const imageInputRef = useRef<HTMLInputElement>(null);
  const objectUrlsRef = useRef<string[]>([]);
  /** set by a block's "insert image below" button, used by the next picked image */
  const insertAfterRef = useRef<{ page: number; index: number } | null>(null);

  const defaultKeepBreaks = true;
  const defaultLoading = true;

  const [pages, setPages] = useState<DocPage[]>([]);
  const [loading, setLoading] = useState(defaultLoading);
  const [keepPageBreaks, setKeepPageBreaks] = useState(defaultKeepBreaks);
  const [targetPageForAdd, setTargetPageForAdd] = useState(1);
  const [sigOpen, setSigOpen] = useState(false);
  const [busyMode, setBusyMode] = useState<'pdf' | 'docx' | null>(null);

  const unsupportedList = useMemo(() => {
    const allText = pages.flatMap((page) =>
      page.blocks.map((block) => (block.kind === 'image' ? block.caption ?? '' : block.text)),
    );
    return Array.from(new Set(unsupportedChars(allText.join('\n').replace(/[\n\r\t]/g, ''))));
  }, [pages]);

  const totalBlocks = useMemo(() => pages.reduce((sum, docPage) => sum + docPage.blocks.length, 0), [pages]);

  const updateBlock = (pageNumber: number, blockId: string, updater: (block: DocBlock) => DocBlock) => {
    setPages((prev) =>
      prev.map((docPage) =>
        docPage.pageNumber === pageNumber
          ? { ...docPage, blocks: docPage.blocks.map((block) => (block.id === blockId ? updater(block) : block)) }
          : docPage,
      ),
    );
  };

  const removeBlock = (pageNumber: number, blockId: string) => {
    setPages((prev) =>
      prev.map((docPage) =>
        docPage.pageNumber === pageNumber
          ? { ...docPage, blocks: docPage.blocks.filter((block) => block.id !== blockId) }
          : docPage,
      ),
    );
  };

  const moveBlock = (pageNumber: number, index: number, direction: -1 | 1) => {
    setPages((prev) =>
      prev.map((docPage) => {
        if (docPage.pageNumber !== pageNumber) return docPage;
        const targetIndex = index + direction;
        if (targetIndex < 0 || targetIndex >= docPage.blocks.length) return docPage;

        const nextBlocks = [...docPage.blocks];
        const [moved] = nextBlocks.splice(index, 1);
        if (!moved) return docPage;
        nextBlocks.splice(targetIndex, 0, moved);
        return { ...docPage, blocks: nextBlocks };
      }),
    );
  };

  const appendBlock = (pageNumber: number, block: DocBlock) => {
    setPages((prev) => {
      if (!prev.length) return [{ pageNumber: 1, blocks: [block] }];
      return prev.map((docPage) =>
        docPage.pageNumber === pageNumber ? { ...docPage, blocks: [...docPage.blocks, block] } : docPage,
      );
    });
  };

  const pickImage = (after: { page: number; index: number } | null = null) => {
    insertAfterRef.current = after;
    imageInputRef.current?.click();
  };

  const addTextBlock = (kind: 'heading' | 'paragraph' | 'list', pageNumber = targetPageForAdd) => {
    const block: DocBlock = {
      id: `doc-b-${nextDocBlockId++}`,
      kind,
      level: kind === 'heading' ? 2 : 3,
      text: kind === 'heading' ? 'New Section Heading' : kind === 'list' ? '• List item' : 'Write paragraph text here...',
      bold: kind === 'heading',
      italic: false,
      fontSize: kind === 'heading' ? 16 : 11,
    };
    appendBlock(pageNumber, block);
  };

  const handleImageFile = async (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) return;

    try {
      const encoded = await readImageAsPng(file);
      objectUrlsRef.current.push(encoded.url);
      const block: DocBlock = {
        id: `doc-img-${nextDocBlockId++}`,
        kind: 'image',
        png: encoded.png,
        url: encoded.url,
        width: encoded.width,
        height: encoded.height,
        caption: '',
      };
      const after = insertAfterRef.current;
      insertAfterRef.current = null;
      if (!after) appendBlock(targetPageForAdd, block);
      else setPages((prev) => prev.map((docPage) => (docPage.pageNumber === after.page
        ? { ...docPage, blocks: docPage.blocks.toSpliced(after.index + 1, 0, block) }
        : docPage)));
    } catch (err) {
      onError((err as Error).message);
    }
  };

  const handleInsertSignature = (sig: SignatureResult) => {
    const width = 220;
    const height = Math.max(36, Math.round(width * sig.aspect));
    const ownedUrl = URL.createObjectURL(new Blob([sig.png as BlobPart], { type: 'image/png' }));
    objectUrlsRef.current.push(ownedUrl);
    appendBlock(targetPageForAdd, {
      id: `doc-sig-${nextDocBlockId++}`,
      kind: 'image',
      png: sig.png,
      url: ownedUrl,
      width,
      height,
      caption: 'Signature',
    });
    setSigOpen(false);
  };

  const handleExportPdf = async () => {
    setBusyMode('pdf');
    onError(undefined);
    try {
      const bytes = await buildPdfFromDocument(pages, {
        title: baseName(pdf.file.name),
        keepPageBreaks,
      });
      const outName = `${baseName(pdf.file.name)}-typeset.pdf`;
      download(bytes, outName);
      onDone(`Typeset PDF exported · ${formatBytes(bytes.length)} · ${outName}`);
    } catch (err) {
      onError((err as Error).message);
    } finally {
      setBusyMode(null);
    }
  };

  const handleExportDocx = async () => {
    setBusyMode('docx');
    onError(undefined);
    try {
      const bytes = await buildDocxFromDocument(pages, {
        title: baseName(pdf.file.name),
        keepPageBreaks,
      });
      const outName = `${baseName(pdf.file.name)}-editable.docx`;
      download(bytes, outName, 'application/vnd.openxmlformats-officedocument.wordprocessingml.document');
      onDone(`Editable Word document exported · ${formatBytes(bytes.length)} · ${outName}`);
    } catch (err) {
      onError((err as Error).message);
    } finally {
      setBusyMode(null);
    }
  };

  useEffect(() => {
    let alive = true;
    setLoading(true);
    void (async () => {
      try {
        const extracted = await extractDocumentPages(pdf.doc);
        if (!alive) return;
        extracted.forEach((docPage) => {
          docPage.blocks.forEach((block) => {
            if (block.kind === 'image' && block.url) objectUrlsRef.current.push(block.url);
          });
        });
        setPages(extracted);
        setTargetPageForAdd(extracted[0]?.pageNumber ?? 1);
      } catch (err) {
        if (alive) onError((err as Error).message);
      } finally {
        if (alive) setLoading(false);
      }
    })();

    return () => {
      alive = false;
    };
  }, [pdf, onError]);

  useEffect(
    () => () => {
      objectUrlsRef.current.forEach((url) => URL.revokeObjectURL(url));
    },
    [],
  );

  return {
    imageInputRef,
    pickImage,
    pages,
    loading,
    keepPageBreaks,
    setKeepPageBreaks,
    setTargetPageForAdd,
    sigOpen,
    setSigOpen,
    busyMode,
    unsupportedList,
    totalBlocks,
    updateBlock,
    removeBlock,
    moveBlock,
    addTextBlock,
    handleImageFile,
    handleInsertSignature,
    handleExportPdf,
    handleExportDocx,
  };
}
