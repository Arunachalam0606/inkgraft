import {
  useEffect,
  useRef,
  useState,
  type ChangeEvent,
  type KeyboardEvent,
  type PointerEvent as ReactPointerEvent,
  type RefObject,
} from 'react';

import { motion } from 'motion/react';

import { useSinglePdf, type LoadedPdf } from '../components/pages';
import {
  renderTypedSignature,
  trimCanvasToPng,
  useDocumentEditorLogic,
  useInPlaceEditorLogic,
  type EditorMode,
  type OverlayElement,
  type SignatureResult,
} from '../hooks/useEditPdfLogic';

import { Button, Done, Dropzone, ErrorNote, FileChip, Group, Segmented, inputCls } from '../components/ui';

import { type DocBlock, type ExtractedTextItem, type FontFamilyKind } from '../lib/pdfEdit';

import {
  ArrowDownIcon,
  ArrowUpIcon,
  BoldIcon,
  ChevronLeftIcon,
  ChevronRightIcon,
  DownloadIcon,
  EraserIcon,
  EyeIcon,
  FileTextIcon,
  HeadingIcon,
  HighlighterIcon,
  ImagePlusIcon,
  ItalicIcon,
  ListIcon,
  PenLineIcon,
  PlusIcon,
  RotateCcwIcon,
  SignatureIcon,
  Trash2Icon,
  TypeIcon,
  XIcon,
} from 'lucide-react';

const TEXT_COLORS = [
  { label: 'Black', value: '#15171c' },
  { label: 'Blue', value: '#1d3fbf' },
  { label: 'Red', value: '#c4232f' },
  { label: 'White', value: '#ffffff' },
] as const;

const SIGNATURE_INKS = [
  { label: 'Black', value: '#111318' },
  { label: 'Blue', value: '#1d3fbf' },
] as const;

const HIGHLIGHT_COLORS = [
  { label: 'Yellow', value: '#ffdc1a' },
  { label: 'Green', value: '#6ee7b7' },
  { label: 'Blue', value: '#93c5fd' },
  { label: 'Pink', value: '#f9a8d4' },
] as const;

const FONT_FAMILIES: { label: string; value: FontFamilyKind }[] = [
  { label: 'Sans', value: 'sans-serif' },
  { label: 'Serif', value: 'serif' },
  { label: 'Mono', value: 'monospace' },
];

const CSS_FONT_STACK: Record<FontFamilyKind, string> = {
  'sans-serif': 'Helvetica, Arial, sans-serif',
  serif: 'Georgia, "Times New Roman", serif',
  monospace: 'ui-monospace, SFMono-Regular, Menlo, monospace',
};

// ---------- Top-level Component ----------

export function EditPdf() {
  const { pdf, error, open, reset, setError } = useSinglePdf();

  const defaultMode: EditorMode = 'in-place';
  const defaultDone: string | undefined = undefined;

  const [mode, setMode] = useState<EditorMode>(defaultMode);
  const [done, setDone] = useState<string | undefined>(defaultDone);

  const handleOpenFile = (files: File[]) => {
    const file = files[0];
    if (!file) return;
    setDone(undefined);
    void open(file);
  };

  const handleReset = () => {
    reset();
    setDone(undefined);
    setMode(defaultMode);
  };

  if (!pdf) {
    return (
      <section>
        <Dropzone
          onFiles={handleOpenFile}
          hint="Edit existing text directly on the page, sign, or reflow into an editable Word (.docx) / PDF."
        />

        <ErrorNote error={error} />
      </section>
    );
  }

  const modeDescription =
    mode === 'in-place'
      ? 'Click any existing text on the page to rewrite or delete it right at its original coordinates—preserving layout, tables, and graphics. Add new text, images, signatures, white-out, and highlights.'
      : 'Extracts text and images into flowing, editable blocks per page so text reflows cleanly when edited or reordered. Export a freshly typeset PDF or an editable Word (.docx) file.';

  return (
    <section>
      <FileChip file={pdf.file} extra={` · ${pdf.count} pages`} onRemove={handleReset} />

      <div className="mt-4 flex flex-col gap-3 rounded-2xl border border-line bg-surface p-4 md:flex-row md:items-center md:justify-between">
        <div className="space-y-1">
          <span className="block text-[12px] font-medium tracking-wide text-muted uppercase">Editing Mode</span>

          <p className="max-w-[660px] text-[13px] leading-relaxed text-muted">{modeDescription}</p>
        </div>

        <Segmented
          id="edit-pdf-mode"
          value={mode}
          onChange={setMode}
          options={[
            { value: 'in-place', label: 'In-Place Page Editor' },
            { value: 'document', label: 'Document Mode' },
          ]}
        />
      </div>

      <ErrorNote error={error} />

      {mode === 'in-place' ? (
        <InPlaceEditor pdf={pdf} onDone={setDone} onError={setError} />
      ) : (
        <DocumentEditor pdf={pdf} onDone={setDone} onError={setError} />
      )}

      <Done show={!!done} title="Saved — downloading" detail={done} onAgain={handleReset} />
    </section>
  );
}

// ---------- In-Place Page Editor View ----------

function InPlaceEditor({
  pdf,
  onDone,
  onError,
}: {
  pdf: LoadedPdf;
  onDone: (detail: string) => void;
  onError: (message?: string) => void;
}) {
  const logic = useInPlaceEditorLogic(pdf, onDone, onError);

  const handleAddText = () => logic.addOverlay('text');
  const handleAddWhiteout = () => logic.addOverlay('white');
  const handleAddHighlight = () => logic.addOverlay('mark');
  const handleOpenSig = () => logic.setSigOpen(true);
  const handleCloseSig = () => logic.setSigOpen(false);
  const handlePickImage = () => logic.fileInputRef.current?.click();
  const handleToggleOutlines = () => logic.setShowOutlines((prev) => !prev);
  const saveButtonLabel = logic.totalChanges > 0 ? `Save PDF (${logic.totalChanges})` : 'Save PDF';

  return (
    <div className="mt-4">
      <div className="sticky top-14 z-20 flex flex-wrap items-center gap-2 rounded-2xl border border-line bg-surface/90 p-2.5 backdrop-blur-xl lg:top-2">
        <Button variant="secondary" onClick={handleAddText}>
          <TypeIcon className="size-4" />
          <span>Add Text</span>
        </Button>

        <Button variant="secondary" onClick={handleOpenSig}>
          <SignatureIcon className="size-4" />
          <span>Signature</span>
        </Button>

        <Button variant="secondary" onClick={handlePickImage}>
          <ImagePlusIcon className="size-4" />
          <span>Image</span>
        </Button>

        <Button variant="secondary" onClick={handleAddWhiteout}>
          <EraserIcon className="size-4" />
          <span>White-out</span>
        </Button>

        <Button variant="secondary" onClick={handleAddHighlight}>
          <HighlighterIcon className="size-4" />
          <span>Highlight</span>
        </Button>

        <input ref={logic.fileInputRef} type="file" accept="image/*" hidden onChange={logic.handleImageUpload} />

        <button
          type="button"
          onClick={handleToggleOutlines}
          aria-pressed={logic.showOutlines}
          className={`inline-flex items-center gap-1.5 rounded-xl border px-3 py-2 text-[12.5px] transition-colors ${
            logic.showOutlines ? 'border-accent bg-accent/12 text-fg' : 'border-line text-muted hover:text-fg'
          }`}
        >
          <EyeIcon className="size-3.5" />
          <span>Text boxes ({logic.pageItems.length})</span>
        </button>

        <span className="ml-auto flex items-center gap-1 text-[13px]">
          <button
            type="button"
            aria-label="Previous page"
            disabled={logic.page <= 1}
            onClick={logic.handlePreviousPage}
            className="rounded-lg p-1.5 hover:bg-surface-2 disabled:opacity-30"
          >
            <ChevronLeftIcon className="size-4" />
          </button>

          <span className="tabular-nums">
            {logic.page} / {pdf.count}
          </span>

          <button
            type="button"
            aria-label="Next page"
            disabled={logic.page >= pdf.count}
            onClick={logic.handleNextPage}
            className="rounded-lg p-1.5 hover:bg-surface-2 disabled:opacity-30"
          >
            <ChevronRightIcon className="size-4" />
          </button>
        </span>

        <Button busy={logic.busy} disabled={!logic.totalChanges} onClick={logic.handleSavePdf}>
          <DownloadIcon className="size-4" />
          <span>{saveButtonLabel}</span>
        </Button>
      </div>

      {logic.selectedExtracted && (
        <ExtractedInspector
          item={logic.selectedExtracted}
          dirty={logic.isItemDirty(logic.selectedExtracted)}
          coverHex={logic.coverById[logic.selectedExtracted.id] ?? '#ffffff'}
          textEditorRef={logic.textEditorRef}
          onUpdate={(patch) => logic.updateExtractedItem(logic.selectedExtracted!.id, patch)}
          onReset={() => logic.resetExtractedItem(logic.selectedExtracted!)}
          onChangeCover={(hex) =>
            logic.setCoverById((prev) => ({ ...prev, [logic.selectedExtracted!.id]: hex }))
          }
        />
      )}

      {logic.selectedOverlay && (
        <OverlayInspector
          overlay={logic.selectedOverlay}
          onChangeText={logic.handleOverlayTextChange}
          onUpdate={(patch) => logic.updateOverlay(logic.selectedOverlay!.id, patch)}
          onRemove={logic.removeSelectedOverlay}
        />
      )}

      {logic.noTextOnPage && (
        <p className="mt-3 text-[13px] text-amber-400">
          No embedded text was found on page {logic.page} (it looks like a scan). You can still add text, signatures, images, white-out, or highlights here, or use Scan Editor / OCR first.
        </p>
      )}

      {logic.unsupportedList.length > 0 && (
        <p className="mt-2 text-[13px] text-amber-400">
          The built-in PDF fonts can’t draw {logic.unsupportedList.slice(0, 4).join(' ')} — they’ll export as “?”.
        </p>
      )}

      <div
        ref={logic.boxRef}
        onPointerDown={logic.handleCanvasPointerDown}
        className="relative mt-4 overflow-hidden rounded-lg bg-white shadow-[0_20px_60px_-25px_rgb(0_0_0/0.6)] select-none"
      >
        {logic.pageUrl ? (
          <img src={logic.pageUrl} data-bg-canvas="1" alt={`Page ${logic.page}`} className="block w-full" draggable={false} />
        ) : (
          <div className="aspect-[3/4]" />
        )}

        {logic.pageItems.map((item) => (
          <ExtractedItemBox
            key={item.id}
            item={item}
            dirty={logic.isItemDirty(item)}
            selected={logic.selection?.source === 'extracted' && logic.selection.id === item.id}
            showOutline={logic.showOutlines}
            scalePxPerPt={logic.scalePxPerPt}
            coverHex={logic.coverById[item.id] ?? '#ffffff'}
            containerRef={logic.boxRef}
            onSelect={() => logic.setSelection({ source: 'extracted', id: item.id })}
            onMove={(fx, fy) => logic.updateExtractedItem(item.id, { fx, fy })}
          />
        ))}

        {logic.pageOverlays.map((overlay) => (
          <OverlayItemBox
            key={overlay.id}
            overlay={overlay}
            scalePxPerPt={logic.scalePxPerPt}
            selected={logic.selection?.source === 'overlay' && logic.selection.id === overlay.id}
            containerRef={logic.boxRef}
            onSelect={() => logic.setSelection({ source: 'overlay', id: overlay.id })}
            onChange={(patch) => logic.updateOverlay(overlay.id, patch)}
          />
        ))}
      </div>

      <SignatureModal open={logic.sigOpen} onClose={handleCloseSig} onInsert={logic.handleInsertSignature} />
    </div>
  );
}

// ---------- Inspector Panels ----------

function ExtractedInspector(props: {
  item: ExtractedTextItem;
  dirty: boolean;
  coverHex: string;
  textEditorRef: RefObject<HTMLTextAreaElement | null>;
  onUpdate: (patch: Partial<ExtractedTextItem>) => void;
  onReset: () => void;
  onChangeCover: (hex: string) => void;
}) {
  const { item, dirty, coverHex, textEditorRef, onUpdate, onReset, onChangeCover } = props;

  const statusLabel = item.deleted ? 'Deleted original text' : dirty ? 'Modified PDF text' : 'Existing PDF text';
  const toggleButtonLabel = item.deleted ? 'Restore' : 'Delete text';

  const handleToggleDelete = () => onUpdate({ deleted: !item.deleted });
  const handleToggleBold = () => onUpdate({ bold: !item.bold });
  const handleToggleItalic = () => onUpdate({ italic: !item.italic });
  const handleTextChange = (event: ChangeEvent<HTMLTextAreaElement>) => onUpdate({ text: event.target.value });
  const handleSizeChange = (event: ChangeEvent<HTMLInputElement>) =>
    onUpdate({ fontSize: Math.max(6, Number(event.target.value) || 12) });
  const handleCoverChange = (event: ChangeEvent<HTMLInputElement>) => onChangeCover(event.target.value);

  return (
    <motion.div
      initial={{ opacity: 0, y: -4 }}
      animate={{ opacity: 1, y: 0 }}
      className="mt-3 space-y-3 rounded-2xl border border-line bg-surface p-3.5"
    >
      <div className="flex flex-wrap items-center gap-2">
        <span className="rounded-full bg-accent/15 px-2.5 py-0.5 text-[11.5px] font-medium text-accent">
          {statusLabel}
        </span>

        <span className="max-w-[360px] truncate text-[12px] text-faint">Original: “{item.originalText}”</span>

        <div className="ml-auto flex items-center gap-2">
          <Button variant="secondary" onClick={onReset}>
            <RotateCcwIcon className="size-3.5" />
            <span>Reset</span>
          </Button>

          <Button variant="secondary" onClick={handleToggleDelete}>
            <Trash2Icon className="size-3.5" />
            <span>{toggleButtonLabel}</span>
          </Button>
        </div>
      </div>

      {!item.deleted && (
        <div className="flex flex-wrap items-center gap-3">
          <textarea
            ref={textEditorRef}
            value={item.text}
            onChange={handleTextChange}
            rows={2}
            aria-label="Edit existing PDF text"
            className="min-w-[240px] flex-1 rounded-xl border border-line-strong bg-bg px-3 py-2 text-[14px] outline-none focus:border-line-strong"
          />

          <Group label="Font">
            <Segmented
              id="extracted-font"
              value={item.fontFamily}
              onChange={(fontFamily) => onUpdate({ fontFamily })}
              options={FONT_FAMILIES}
            />
          </Group>

          <label className="flex items-center gap-1.5 text-[13px] text-muted">
            <span>Size</span>

            <input
              type="number"
              min={6}
              max={72}
              step={0.5}
              value={item.fontSize}
              onChange={handleSizeChange}
              className="w-16 rounded-lg border border-line-strong bg-bg px-2 py-1.5 text-fg"
            />
          </label>

          <div className="flex items-center gap-1">
            <button
              type="button"
              aria-label="Bold"
              aria-pressed={item.bold}
              onClick={handleToggleBold}
              className={`rounded-lg border p-2 transition-colors ${
                item.bold ? 'border-accent bg-accent/15 text-fg' : 'border-line text-muted'
              }`}
            >
              <BoldIcon className="size-4" />
            </button>

            <button
              type="button"
              aria-label="Italic"
              aria-pressed={item.italic}
              onClick={handleToggleItalic}
              className={`rounded-lg border p-2 transition-colors ${
                item.italic ? 'border-accent bg-accent/15 text-fg' : 'border-line text-muted'
              }`}
            >
              <ItalicIcon className="size-4" />
            </button>
          </div>

          <Group label="Ink">
            <Segmented
              id="extracted-color"
              value={item.color}
              onChange={(color) => onUpdate({ color })}
              options={TEXT_COLORS.map((colorOpt) => ({ value: colorOpt.value, label: colorOpt.label }))}
            />
          </Group>

          <label className="flex items-center gap-1.5 text-[12.5px] text-muted">
            <span>Cover fill</span>

            <input
              type="color"
              value={coverHex}
              onChange={handleCoverChange}
              className="size-7 cursor-pointer rounded border border-line-strong bg-transparent"
            />
          </label>
        </div>
      )}
    </motion.div>
  );
}

function OverlayInspector(props: {
  overlay: OverlayElement;
  onChangeText: (text: string) => void;
  onUpdate: (patch: Partial<OverlayElement>) => void;
  onRemove: () => void;
}) {
  const { overlay, onChangeText, onUpdate, onRemove } = props;

  const handleToggleBold = () => onUpdate({ bold: !overlay.bold });
  const handleToggleItalic = () => onUpdate({ italic: !overlay.italic });
  const handleSizeChange = (event: ChangeEvent<HTMLInputElement>) =>
    onUpdate({ size: Math.max(6, Number(event.target.value) || 14) });
  const handleTextInput = (event: ChangeEvent<HTMLTextAreaElement>) => onChangeText(event.target.value);
  const imageHint = overlay.isSignature
    ? 'Signature — drag to place, corner handle to resize'
    : 'Image — drag to place, corner handle to resize';

  return (
    <motion.div
      initial={{ opacity: 0, y: -4 }}
      animate={{ opacity: 1, y: 0 }}
      className="mt-3 flex flex-wrap items-center gap-3 rounded-2xl border border-line bg-surface p-3.5"
    >
      {overlay.kind === 'text' && (
        <>
          <textarea
            value={overlay.text ?? ''}
            onChange={handleTextInput}
            rows={2}
            aria-label="Added text"
            className="min-w-[220px] flex-1 rounded-xl border border-line-strong bg-bg px-3 py-2 text-[14px] outline-none focus:border-line-strong"
          />

          <Group label="Font">
            <Segmented
              id="overlay-font"
              value={overlay.fontFamily ?? 'sans-serif'}
              onChange={(fontFamily) => onUpdate({ fontFamily })}
              options={FONT_FAMILIES}
            />
          </Group>

          <label className="flex items-center gap-1.5 text-[13px] text-muted">
            <span>Size</span>

            <input
              type="number"
              min={6}
              max={72}
              value={overlay.size ?? 14}
              onChange={handleSizeChange}
              className="w-16 rounded-lg border border-line-strong bg-bg px-2 py-1 text-fg"
            />
          </label>

          <div className="flex items-center gap-1">
            <button
              type="button"
              aria-label="Bold"
              aria-pressed={!!overlay.bold}
              onClick={handleToggleBold}
              className={`rounded-lg border p-2 transition-colors ${
                overlay.bold ? 'border-accent bg-accent/15 text-fg' : 'border-line text-muted'
              }`}
            >
              <BoldIcon className="size-4" />
            </button>

            <button
              type="button"
              aria-label="Italic"
              aria-pressed={!!overlay.italic}
              onClick={handleToggleItalic}
              className={`rounded-lg border p-2 transition-colors ${
                overlay.italic ? 'border-accent bg-accent/15 text-fg' : 'border-line text-muted'
              }`}
            >
              <ItalicIcon className="size-4" />
            </button>
          </div>

          <Group label="Colour">
            <Segmented
              id="overlay-color"
              value={overlay.color ?? '#15171c'}
              onChange={(color) => onUpdate({ color })}
              options={TEXT_COLORS.slice(0, 3).map((colorOpt) => ({ value: colorOpt.value, label: colorOpt.label }))}
            />
          </Group>
        </>
      )}

      {overlay.kind === 'mark' && (
        <Group label="Highlight colour">
          <Segmented
            id="highlight-color"
            value={overlay.color ?? '#ffdc1a'}
            onChange={(color) => onUpdate({ color })}
            options={HIGHLIGHT_COLORS.map((colorOpt) => ({ value: colorOpt.value, label: colorOpt.label }))}
          />
        </Group>
      )}

      {overlay.kind === 'image' && <span className="text-[13px] text-muted">{imageHint}</span>}

      {overlay.kind === 'white' && (
        <span className="text-[13px] text-muted">White-out box — drag corners to cover an area</span>
      )}

      <Button variant="secondary" className="ml-auto" onClick={onRemove}>
        <Trash2Icon className="size-4" />
        <span>Remove</span>
      </Button>
    </motion.div>
  );
}

// ---------- Canvas Items ----------

function ExtractedItemBox(props: {
  item: ExtractedTextItem;
  dirty: boolean;
  selected: boolean;
  showOutline: boolean;
  scalePxPerPt: number;
  coverHex: string;
  containerRef: RefObject<HTMLDivElement | null>;
  onSelect: () => void;
  onMove: (fx: number, fy: number) => void;
}) {
  const { item, dirty, selected, showOutline, scalePxPerPt, coverHex, containerRef, onSelect, onMove } = props;

  const handlePointerDown = (event: ReactPointerEvent<HTMLDivElement>) => {
    event.stopPropagation();
    event.preventDefault();
    onSelect();

    const container = containerRef.current;
    if (!container) return;

    const rect = container.getBoundingClientRect();
    const startX = event.clientX;
    const startY = event.clientY;
    const initFx = item.fx;
    const initFy = item.fy;

    const onMoveWindow = (moveEvent: PointerEvent) => {
      const dx = (moveEvent.clientX - startX) / rect.width;
      const dy = (moveEvent.clientY - startY) / rect.height;
      if (Math.abs(dx) < 0.002 && Math.abs(dy) < 0.002) return;
      onMove(
        Math.min(1 - item.fw, Math.max(0, initFx + dx)),
        Math.min(1 - item.fh, Math.max(0, initFy + dy)),
      );
    };

    const onUpWindow = () => {
      window.removeEventListener('pointermove', onMoveWindow);
      window.removeEventListener('pointerup', onUpWindow);
    };

    window.addEventListener('pointermove', onMoveWindow);
    window.addEventListener('pointerup', onUpWindow);
  };

  const handleKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    const stepMap: Record<string, [number, number]> = {
      ArrowLeft: [-0.004, 0],
      ArrowRight: [0.004, 0],
      ArrowUp: [0, -0.004],
      ArrowDown: [0, 0.004],
    };
    const delta = stepMap[event.key];
    if (!delta) return;

    event.preventDefault();
    onMove(
      Math.min(1 - item.fw, Math.max(0, item.fx + delta[0])),
      Math.min(1 - item.fh, Math.max(0, item.fy + delta[1])),
    );
  };

  const outlineClass = selected
    ? 'outline-2 outline-accent bg-accent/8'
    : showOutline
      ? 'outline-1 outline-dashed outline-accent/35 hover:outline-accent hover:bg-accent/10'
      : 'hover:outline-1 hover:outline-dashed hover:outline-accent/80 hover:bg-accent/10';

  return (
    <>
      {dirty && (
        <span
          aria-hidden
          className="pointer-events-none absolute"
          style={{
            left: `${item.origFx * 100}%`,
            top: `${item.origFy * 100}%`,
            width: `${item.origFw * 100}%`,
            height: `${item.origFh * 100}%`,
            backgroundColor: coverHex,
          }}
        />
      )}

      <div
        role="button"
        tabIndex={0}
        aria-label={`Edit text: ${item.text}`}
        onPointerDown={handlePointerDown}
        onKeyDown={handleKeyDown}
        className={`absolute cursor-pointer touch-none transition-colors ${outlineClass}`}
        style={{
          left: `${item.fx * 100}%`,
          top: `${item.fy * 100}%`,
          minWidth: `${item.fw * 100}%`,
          minHeight: `${item.fh * 100}%`,
        }}
      >
        {dirty && !item.deleted && (
          <span
            className="block whitespace-pre leading-[1.2]"
            style={{
              fontFamily: CSS_FONT_STACK[item.fontFamily],
              fontSize: item.fontSize * scalePxPerPt,
              fontWeight: item.bold ? 700 : 400,
              fontStyle: item.italic ? 'italic' : 'normal',
              color: item.color,
            }}
          >
            {item.text}
          </span>
        )}

        {item.deleted && (
          <span className="grid size-full place-items-center text-[10px] font-medium text-rose-600/80">
            Removed
          </span>
        )}
      </div>
    </>
  );
}

function OverlayItemBox(props: {
  overlay: OverlayElement;
  scalePxPerPt: number;
  selected: boolean;
  containerRef: RefObject<HTMLDivElement | null>;
  onSelect: () => void;
  onChange: (patch: Partial<OverlayElement>) => void;
}) {
  const { overlay, scalePxPerPt, selected, containerRef, onSelect, onChange } = props;

  const startDrag = (event: ReactPointerEvent<HTMLElement>, mode: 'move' | 'size') => {
    event.stopPropagation();
    event.preventDefault();
    onSelect();

    const container = containerRef.current;
    if (!container) return;

    const rect = container.getBoundingClientRect();
    const startX = event.clientX;
    const startY = event.clientY;
    const snap = { ...overlay };

    const onMoveWindow = (moveEvent: PointerEvent) => {
      const dx = (moveEvent.clientX - startX) / rect.width;
      const dy = (moveEvent.clientY - startY) / rect.height;
      if (mode === 'move') {
        onChange({
          fx: Math.min(1 - snap.fw, Math.max(0, snap.fx + dx)),
          fy: Math.min(1 - snap.fh, Math.max(0, snap.fy + dy)),
        });
        return;
      }

      onChange({
        fw: Math.max(0.02, Math.min(1 - snap.fx, snap.fw + dx)),
        fh: Math.max(0.012, Math.min(1 - snap.fy, snap.fh + dy)),
      });
    };

    const onUpWindow = () => {
      window.removeEventListener('pointermove', onMoveWindow);
      window.removeEventListener('pointerup', onUpWindow);
    };

    window.addEventListener('pointermove', onMoveWindow);
    window.addEventListener('pointerup', onUpWindow);
  };

  const handleMovePointerDown = (event: ReactPointerEvent<HTMLDivElement>) => startDrag(event, 'move');
  const handleSizePointerDown = (event: ReactPointerEvent<HTMLSpanElement>) => startDrag(event, 'size');

  const handleKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    const stepMap: Record<string, [number, number]> = {
      ArrowLeft: [-0.005, 0],
      ArrowRight: [0.005, 0],
      ArrowUp: [0, -0.005],
      ArrowDown: [0, 0.005],
    };
    const delta = stepMap[event.key];
    if (!delta) return;

    event.preventDefault();
    onChange({
      fx: Math.min(1 - overlay.fw, Math.max(0, overlay.fx + delta[0])),
      fy: Math.min(1 - overlay.fh, Math.max(0, overlay.fy + delta[1])),
    });
  };

  const style = {
    left: `${overlay.fx * 100}%`,
    top: `${overlay.fy * 100}%`,
    width: `${overlay.fw * 100}%`,
    height: `${overlay.fh * 100}%`,
  };

  return (
    <div
      tabIndex={0}
      aria-label={`${overlay.kind} overlay`}
      onPointerDown={handleMovePointerDown}
      onKeyDown={handleKeyDown}
      style={style}
      className={`absolute cursor-move touch-none ${
        selected ? 'outline-2 outline-accent' : 'outline-1 outline-dashed outline-accent/45 hover:outline-accent/80'
      }`}
    >
      {overlay.kind === 'white' && <span className="block size-full bg-white" />}

      {overlay.kind === 'mark' && (
        <span
          className="block size-full mix-blend-multiply"
          style={{ backgroundColor: overlay.color ?? '#ffdc1a', opacity: 0.42 }}
        />
      )}

      {overlay.kind === 'image' && overlay.img && (
        <img src={overlay.img.url} alt="" className="pointer-events-none size-full object-fill" draggable={false} />
      )}

      {overlay.kind === 'text' && (
        <span
          className="block size-full overflow-hidden whitespace-pre leading-[1.2]"
          style={{
            fontFamily: CSS_FONT_STACK[overlay.fontFamily ?? 'sans-serif'],
            fontSize: (overlay.size ?? 14) * scalePxPerPt,
            color: overlay.color ?? '#15171c',
            fontWeight: overlay.bold ? 700 : 400,
            fontStyle: overlay.italic ? 'italic' : 'normal',
          }}
        >
          {overlay.text}
        </span>
      )}

      {selected && (
        <span
          aria-hidden
          onPointerDown={handleSizePointerDown}
          className="absolute -right-1.5 -bottom-1.5 size-3.5 cursor-nwse-resize rounded-sm border-2 border-white bg-accent"
        />
      )}
    </div>
  );
}

// ---------- Signature Modal ----------

function SignatureModal({
  open,
  onClose,
  onInsert,
}: {
  open: boolean;
  onClose: () => void;
  onInsert: (sig: SignatureResult) => void;
}) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const strokeRef = useRef<{ x: number; y: number; mx: number; my: number } | null>(null);

  const defaultMode: 'draw' | 'type' = 'draw';
  const defaultInk = SIGNATURE_INKS[0].value;
  const defaultEmpty = true;

  const [mode, setMode] = useState<'draw' | 'type'>(defaultMode);
  const [ink, setInk] = useState<string>(defaultInk);
  const [typedName, setTypedName] = useState('');
  const [emptyPad, setEmptyPad] = useState(defaultEmpty);
  const [sig, setSig] = useState<SignatureResult | null>(null);

  const clearPad = () => {
    const canvas = canvasRef.current;
    if (canvas) canvas.getContext('2d')?.clearRect(0, 0, canvas.width, canvas.height);
    setEmptyPad(true);
    setSig((prev) => {
      if (prev) URL.revokeObjectURL(prev.url);
      return null;
    });
  };

  const toPadPoint = (event: ReactPointerEvent<HTMLCanvasElement>) => {
    const canvas = canvasRef.current!;
    const rect = canvas.getBoundingClientRect();
    return {
      x: (event.clientX - rect.left) * 2,
      y: (event.clientY - rect.top) * 2,
    };
  };

  const handlePadDown = (event: ReactPointerEvent<HTMLCanvasElement>) => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    canvas.setPointerCapture(event.pointerId);
    const point = toPadPoint(event);
    strokeRef.current = { ...point, mx: point.x, my: point.y };
  };

  const handlePadMove = (event: ReactPointerEvent<HTMLCanvasElement>) => {
    const last = strokeRef.current;
    const canvas = canvasRef.current;
    if (!last || !canvas) return;

    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const point = toPadPoint(event);
    const mx = (last.x + point.x) / 2;
    const my = (last.y + point.y) / 2;
    ctx.strokeStyle = ink;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.lineWidth = Math.max(3, 6 - Math.hypot(point.x - last.x, point.y - last.y) / 12);
    ctx.beginPath();
    ctx.moveTo(last.mx, last.my);
    ctx.quadraticCurveTo(last.x, last.y, mx, my);
    ctx.stroke();
    strokeRef.current = { ...point, mx, my };
    if (emptyPad) setEmptyPad(false);
  };

  const handlePadUp = () => {
    if (!strokeRef.current || !canvasRef.current) return;
    strokeRef.current = null;
    void trimCanvasToPng(canvasRef.current).then((result) => {
      setSig((prev) => {
        if (prev) URL.revokeObjectURL(prev.url);
        return result;
      });
    });
  };

  const handleNameChange = (event: ChangeEvent<HTMLInputElement>) => setTypedName(event.target.value);
  const handleInsertClick = () => {
    if (sig) onInsert(sig);
  };

  useEffect(() => {
    if (!open || mode !== 'draw' || !canvasRef.current) return;
    const canvas = canvasRef.current;
    const rect = canvas.getBoundingClientRect();
    canvas.width = Math.max(300, Math.round(rect.width * 2));
    canvas.height = Math.max(160, Math.round(rect.height * 2));
    setEmptyPad(true);
    setSig((prev) => {
      if (prev) URL.revokeObjectURL(prev.url);
      return null;
    });
  }, [open, mode, ink]);

  useEffect(() => {
    if (!open || mode !== 'type') return;
    let alive = true;
    void (async () => {
      const result = await renderTypedSignature(typedName, ink);
      if (!alive) return;
      setSig((prev) => {
        if (prev) URL.revokeObjectURL(prev.url);
        return result;
      });
    })();
    return () => {
      alive = false;
    };
  }, [open, mode, typedName, ink]);

  if (!open) return null;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Create signature"
      className="fixed inset-0 z-50 grid place-items-center bg-black/60 p-4 backdrop-blur-sm"
    >
      <div className="w-full max-w-[460px] space-y-4 rounded-2xl border border-line bg-surface p-5 shadow-2xl">
        <div className="flex items-center justify-between">
          <h2 className="text-[16px] font-semibold">Add Signature</h2>

          <button
            type="button"
            onClick={onClose}
            aria-label="Close signature dialog"
            className="rounded-lg p-1.5 text-muted hover:bg-surface-2 hover:text-fg"
          >
            <XIcon className="size-4" />
          </button>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-3">
          <Segmented
            id="edit-sig-mode"
            value={mode}
            onChange={setMode}
            options={[
              { value: 'draw', label: 'Draw' },
              { value: 'type', label: 'Type' },
            ]}
          />

          <Segmented
            id="edit-sig-ink"
            value={ink}
            onChange={setInk}
            options={SIGNATURE_INKS.map((item) => ({ value: item.value, label: item.label }))}
          />
        </div>

        {mode === 'draw' ? (
          <div className="relative">
            <canvas
              ref={canvasRef}
              onPointerDown={handlePadDown}
              onPointerMove={handlePadMove}
              onPointerUp={handlePadUp}
              onPointerCancel={handlePadUp}
              aria-label="Draw signature"
              className="h-44 w-full touch-none rounded-xl border border-line-strong bg-white"
            />

            {emptyPad && (
              <span className="pointer-events-none absolute inset-0 grid place-items-center text-[14px] text-neutral-400">
                Sign here
              </span>
            )}

            <button
              type="button"
              onClick={clearPad}
              className="absolute top-2 right-2 flex items-center gap-1 rounded-lg bg-neutral-100 px-2 py-1 text-[12px] text-neutral-700 hover:bg-neutral-200"
            >
              <EraserIcon className="size-3.5" />
              <span>Clear</span>
            </button>
          </div>
        ) : (
          <div className="space-y-3">
            <input
              value={typedName}
              onChange={handleNameChange}
              placeholder="Type your full name"
              aria-label="Signature name"
              className={inputCls}
            />

            {sig && (
              <div className="grid h-24 place-items-center rounded-xl bg-white p-3">
                <img src={sig.url} alt="Typed signature preview" className="max-h-full" />
              </div>
            )}
          </div>
        )}

        <div className="flex justify-end gap-2">
          <Button variant="secondary" onClick={onClose}>
            <span>Cancel</span>
          </Button>

          <Button disabled={!sig} onClick={handleInsertClick}>
            <PlusIcon className="size-4" />
            <span>Insert Signature</span>
          </Button>
        </div>
      </div>
    </div>
  );
}

// ---------- Document Mode (Reflowable Editor) ----------

function DocumentEditor({
  pdf,
  onDone,
  onError,
}: {
  pdf: LoadedPdf;
  onDone: (detail: string) => void;
  onError: (message?: string) => void;
}) {
  const logic = useDocumentEditorLogic(pdf, onDone, onError);

  const handleAddParagraph = () => logic.addTextBlock('paragraph');
  const handleAddHeading = () => logic.addTextBlock('heading');
  const handleAddList = () => logic.addTextBlock('list');
  const handlePickImage = () => logic.imageInputRef.current?.click();
  const handleOpenSig = () => logic.setSigOpen(true);
  const handleCloseSig = () => logic.setSigOpen(false);
  const handleToggleBreaks = (event: ChangeEvent<HTMLInputElement>) =>
    logic.setKeepPageBreaks(event.target.checked);

  return (
    <div className="mt-4">
      <div className="sticky top-14 z-20 flex flex-wrap items-center gap-2 rounded-2xl border border-line bg-surface/90 p-2.5 backdrop-blur-xl lg:top-2">
        <Button variant="secondary" onClick={handleAddParagraph}>
          <PenLineIcon className="size-4" />
          <span>+ Paragraph</span>
        </Button>

        <Button variant="secondary" onClick={handleAddHeading}>
          <HeadingIcon className="size-4" />
          <span>+ Heading</span>
        </Button>

        <Button variant="secondary" onClick={handleAddList}>
          <ListIcon className="size-4" />
          <span>+ List item</span>
        </Button>

        <Button variant="secondary" onClick={handlePickImage}>
          <ImagePlusIcon className="size-4" />
          <span>+ Image</span>
        </Button>

        <Button variant="secondary" onClick={handleOpenSig}>
          <SignatureIcon className="size-4" />
          <span>+ Signature</span>
        </Button>

        <input ref={logic.imageInputRef} type="file" accept="image/*" hidden onChange={logic.handleImageFile} />

        <label className="ml-2 flex items-center gap-1.5 text-[12.5px] text-muted">
          <input type="checkbox" checked={logic.keepPageBreaks} onChange={handleToggleBreaks} />

          <span>Keep page breaks</span>
        </label>

        <div className="ml-auto flex flex-wrap items-center gap-2">
          <Button
            variant="secondary"
            busy={logic.busyMode === 'docx'}
            disabled={logic.loading || !logic.totalBlocks}
            onClick={logic.handleExportDocx}
          >
            <FileTextIcon className="size-4" />
            <span>Export .docx</span>
          </Button>

          <Button
            busy={logic.busyMode === 'pdf'}
            disabled={logic.loading || !logic.totalBlocks}
            onClick={logic.handleExportPdf}
          >
            <DownloadIcon className="size-4" />
            <span>Export PDF</span>
          </Button>
        </div>
      </div>

      {logic.unsupportedList.length > 0 && (
        <p className="mt-3 text-[13px] text-amber-400">
          PDF standard fonts can’t draw {logic.unsupportedList.slice(0, 4).join(' ')} (shown as “?” in PDF). Exporting to .docx preserves all characters.
        </p>
      )}

      {logic.loading ? (
        <div className="mt-6 rounded-2xl border border-line bg-surface p-8 text-center text-[14px] text-muted">
          Extracting document paragraphs and images…
        </div>
      ) : (
        <div className="mx-auto mt-5 max-w-[820px] space-y-6">
          {logic.pages.map((docPage) => (
            <div key={docPage.pageNumber} className="space-y-3 rounded-2xl border border-line bg-surface p-5">
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-line pb-3">
                <span className="text-[12.5px] font-semibold tracking-wide text-muted uppercase">
                  Page {docPage.pageNumber} · {docPage.blocks.length} block{docPage.blocks.length === 1 ? '' : 's'}
                </span>

                <button
                  type="button"
                  onClick={() => {
                    logic.setTargetPageForAdd(docPage.pageNumber);
                    logic.addTextBlock('paragraph', docPage.pageNumber);
                  }}
                  className="rounded-lg border border-line px-2.5 py-1 text-[12px] text-muted hover:border-line-strong hover:text-fg"
                >
                  + Add paragraph
                </button>
              </div>

              {docPage.blocks.length === 0 ? (
                <p className="py-4 text-[13px] text-faint">
                  No text or image blocks extracted from this page. Add a paragraph, heading, or image above.
                </p>
              ) : (
                <div className="space-y-3">
                  {docPage.blocks.map((block, index) => (
                    <DocBlockCard
                      key={block.id}
                      block={block}
                      canMoveUp={index > 0}
                      canMoveDown={index < docPage.blocks.length - 1}
                      onUpdate={(updater) => logic.updateBlock(docPage.pageNumber, block.id, updater)}
                      onMove={(direction) => logic.moveBlock(docPage.pageNumber, index, direction)}
                      onRemove={() => logic.removeBlock(docPage.pageNumber, block.id)}
                    />
                  ))}
                </div>
              )}
            </div>
          ))}
        </div>
      )}

      <SignatureModal open={logic.sigOpen} onClose={handleCloseSig} onInsert={logic.handleInsertSignature} />
    </div>
  );
}

function DocBlockCard(props: {
  block: DocBlock;
  canMoveUp: boolean;
  canMoveDown: boolean;
  onUpdate: (updater: (block: DocBlock) => DocBlock) => void;
  onMove: (direction: -1 | 1) => void;
  onRemove: () => void;
}) {
  const { block, canMoveUp, canMoveDown, onUpdate, onMove, onRemove } = props;

  const handleKindChange = (event: ChangeEvent<HTMLSelectElement>) => {
    const val = event.target.value;
    onUpdate((current) => {
      if (current.kind === 'image') return current;
      if (val === 'h1' || val === 'h2' || val === 'h3') {
        const level = Number(val.slice(1)) as 1 | 2 | 3;
        return { ...current, kind: 'heading', level, bold: true };
      }
      return { ...current, kind: val === 'list' ? 'list' : 'paragraph', bold: false };
    });
  };

  const handleToggleBold = () =>
    onUpdate((current) => (current.kind === 'image' ? current : { ...current, bold: !current.bold }));

  const handleToggleItalic = () =>
    onUpdate((current) => (current.kind === 'image' ? current : { ...current, italic: !current.italic }));

  const handleMoveUp = () => onMove(-1);
  const handleMoveDown = () => onMove(1);

  const handleCaptionChange = (event: ChangeEvent<HTMLInputElement>) =>
    onUpdate((current) => (current.kind === 'image' ? { ...current, caption: event.target.value } : current));

  const handleTextChange = (event: ChangeEvent<HTMLTextAreaElement>) =>
    onUpdate((current) => (current.kind === 'image' ? current : { ...current, text: event.target.value }));

  const textAreaClass =
    block.kind === 'image'
      ? ''
      : block.kind === 'heading'
        ? block.level === 1
          ? 'text-[20px] font-bold'
          : block.level === 2
            ? 'text-[16.5px] font-semibold'
            : 'text-[14.5px] font-semibold'
        : 'text-[14px] leading-relaxed';

  return (
    <div className="group rounded-xl border border-line bg-bg/60 p-3.5 transition-colors focus-within:border-accent/70 hover:border-line-strong">
      <div className="mb-2.5 flex flex-wrap items-center gap-2">
        {block.kind === 'image' ? (
          <span className="rounded-md bg-surface-2 px-2 py-0.5 text-[11.5px] font-medium text-muted">
            Image ({block.width}×{block.height})
          </span>
        ) : (
          <>
            <select
              aria-label="Block type"
              value={block.kind === 'heading' ? `h${block.level}` : block.kind}
              onChange={handleKindChange}
              className="rounded-lg border border-line-strong bg-surface px-2 py-1 text-[12px] text-fg outline-none"
            >
              <option value="h1">Heading 1</option>

              <option value="h2">Heading 2</option>

              <option value="h3">Heading 3</option>

              <option value="paragraph">Paragraph</option>

              <option value="list">List item</option>
            </select>

            <button
              type="button"
              aria-label="Toggle bold"
              aria-pressed={block.bold}
              onClick={handleToggleBold}
              className={`rounded-lg border p-1.5 ${
                block.bold ? 'border-accent bg-accent/15 text-fg' : 'border-line text-muted'
              }`}
            >
              <BoldIcon className="size-3.5" />
            </button>

            <button
              type="button"
              aria-label="Toggle italic"
              aria-pressed={block.italic}
              onClick={handleToggleItalic}
              className={`rounded-lg border p-1.5 ${
                block.italic ? 'border-accent bg-accent/15 text-fg' : 'border-line text-muted'
              }`}
            >
              <ItalicIcon className="size-3.5" />
            </button>

            <span className="hidden text-[11px] text-faint sm:inline">Inline **bold** and *italic* supported</span>
          </>
        )}

        <div className="ml-auto flex items-center gap-1">
          <button
            type="button"
            disabled={!canMoveUp}
            aria-label="Move block up"
            onClick={handleMoveUp}
            className="rounded-lg p-1.5 text-muted hover:bg-surface-2 hover:text-fg disabled:opacity-30"
          >
            <ArrowUpIcon className="size-3.5" />
          </button>

          <button
            type="button"
            disabled={!canMoveDown}
            aria-label="Move block down"
            onClick={handleMoveDown}
            className="rounded-lg p-1.5 text-muted hover:bg-surface-2 hover:text-fg disabled:opacity-30"
          >
            <ArrowDownIcon className="size-3.5" />
          </button>

          <button
            type="button"
            aria-label="Delete block"
            onClick={onRemove}
            className="rounded-lg p-1.5 text-muted hover:bg-surface-2 hover:text-rose-400"
          >
            <Trash2Icon className="size-3.5" />
          </button>
        </div>
      </div>

      {block.kind === 'image' ? (
        <div className="space-y-2.5">
          {block.url && (
            <div className="grid max-h-56 place-items-center overflow-hidden rounded-lg bg-white p-2">
              <img src={block.url} alt={block.caption || 'Document image'} className="max-h-48 object-contain" />
            </div>
          )}

          <input
            value={block.caption ?? ''}
            onChange={handleCaptionChange}
            placeholder="Optional image caption"
            aria-label="Image caption"
            className="w-full rounded-lg border border-line bg-surface px-3 py-1.5 text-[13px] outline-none focus:border-line-strong"
          />
        </div>
      ) : (
        <textarea
          value={block.text}
          rows={block.kind === 'heading' ? 1 : Math.min(8, Math.max(2, Math.ceil(block.text.length / 72)))}
          onChange={handleTextChange}
          aria-label="Editable block text"
          className={`w-full resize-y rounded-lg bg-transparent px-1 py-1 outline-none ${textAreaClass} ${
            block.bold ? 'font-bold' : ''
          } ${block.italic ? 'italic' : ''}`}
        />
      )}
    </div>
  );
}
