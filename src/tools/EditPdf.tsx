import { useEffect, useState, type ChangeEvent } from 'react';
import { handoff } from '../lib/router';

import { useSinglePdf, type LoadedPdf } from '../components/pages';
import { useDocumentEditorLogic, type EditorMode } from '../hooks/useEditPdfLogic';
import { Button, Checkbox, Done, Dropzone, ErrorNote, FileChip, Segmented, Select } from '../components/ui';
import { type DocBlock } from '../lib/pdfEdit';
import { InPlaceEditor } from './EditPdfInPlace';
import { SignatureModal } from './SignatureModal';

import {
  ArrowDownIcon, ArrowUpIcon, BoldIcon, DownloadIcon, FileTextIcon, HeadingIcon, ImagePlusIcon, ItalicIcon,
  ListIcon, PenLineIcon, SignatureIcon, Trash2Icon,
} from 'lucide-react';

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

  useEffect(() => {
    const file = handoff.file;
    handoff.file = undefined;
    if (file) void open(file);
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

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

  // on phones the on-the-page editor shares the screen with these two cards instead of scrolling below them
  return (
    <section className={mode === 'in-place' ? 'max-md:flex max-md:h-full max-md:flex-col' : undefined}>
      <FileChip file={pdf.file} extra={` · ${pdf.count} pages`} onRemove={handleReset} />

      <div className="mt-4 flex flex-col gap-3 rounded-2xl border border-line bg-surface p-2 md:p-4 md:flex-row md:items-center md:justify-between">
        <div className="space-y-1">
          <span className="block text-[12px] font-medium tracking-wide text-muted uppercase max-md:sr-only">Editing Mode</span>

          <p className={`max-w-[660px] text-[13px] leading-relaxed text-muted ${mode === 'in-place' ? 'max-md:hidden' : ''}`}>{modeDescription}</p>
        </div>

        <Segmented
          id="edit-pdf-mode"
          value={mode}
          onChange={setMode}
          options={[
            { value: 'in-place', label: 'Edit on the page' },
            { value: 'document', label: 'Convert to editable Word/PDF' },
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
  const handlePickImage = () => logic.pickImage();
  const handleOpenSig = () => logic.setSigOpen(true);
  const handleCloseSig = () => logic.setSigOpen(false);
  const handleToggleBreaks = (checked: boolean) => logic.setKeepPageBreaks(checked);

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

        <Checkbox className="ml-2" checked={logic.keepPageBreaks} onChange={handleToggleBreaks}>Keep page breaks</Checkbox>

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
        <p className="mt-3 text-[13px] text-warning">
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
                      onInsertImage={() => logic.pickImage({ page: docPage.pageNumber, index })}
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
  onInsertImage: () => void;
}) {
  const { block, canMoveUp, canMoveDown, onUpdate, onMove, onRemove, onInsertImage } = props;

  const handleKindChange = (val: string) => {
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
            <Select size="sm" label="Block type" value={block.kind === 'heading' ? `h${block.level}` : block.kind}
              onChange={handleKindChange}
              options={[{ value: 'h1', label: 'Heading 1' }, { value: 'h2', label: 'Heading 2' }, { value: 'h3', label: 'Heading 3' }, { value: 'paragraph', label: 'Paragraph' }, { value: 'list', label: 'List item' }]} />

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
            aria-label="Insert image below"
            title="Insert image below"
            onClick={onInsertImage}
            className="rounded-lg p-1.5 text-muted hover:bg-surface-2 hover:text-fg"
          >
            <ImagePlusIcon className="size-3.5" />
          </button>

          <button
            type="button"
            aria-label="Delete block"
            onClick={onRemove}
            className="rounded-lg p-1.5 text-muted hover:bg-surface-2 hover:text-danger"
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

          <input dir="auto"
            value={block.caption ?? ''}
            onChange={handleCaptionChange}
            placeholder="Optional image caption"
            aria-label="Image caption"
            className="w-full rounded-lg border border-line bg-surface px-3 py-1.5 text-[13px] outline-none focus:border-line-strong"
          />
        </div>
      ) : (
        <textarea dir="auto"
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
