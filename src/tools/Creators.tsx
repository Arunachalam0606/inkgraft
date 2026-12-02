import { useEffect, useRef, useState } from 'react';
import { ArrowDown, ArrowUp, ImagePlus, Plus, Trash2 } from 'lucide-react';
import { PDFDocument, StandardFonts, rgb, type PDFFont } from '@cantoo/pdf-lib';
import { Button, Done, ErrorNote, Field, Group, Segmented, inputCls } from '../components/ui';
import { PreviewPane } from '../components/pages';
import { baseName, download, formatBytes, openPdf, readBytes, renderPage } from '../lib/pdf';
import { inline, type Run, type Style } from '../lib/compose';
import { unsupportedChars } from '../lib/ops';

type DocBlock =
  | { id: string; kind: 'h1' | 'h2' | 'p' | 'quote'; text: string }
  | { id: string; kind: 'bullets'; text: string }
  | { id: string; kind: 'hr' }
  | { id: string; kind: 'image'; name: string; mime: 'image/png' | 'image/jpeg'; bytes: Uint8Array; previewUrl: string; caption: string };

const uid = () => crypto.randomUUID().slice(0, 8);

const safeText = (s: string) =>
  [...s.replace(/\t/g, '    ')].map((c) => (unsupportedChars(c).length ? '?' : c)).join('');

const SAMPLE_BLOCKS: DocBlock[] = [
  { id: 's1', kind: 'h1', text: 'Quarterly Product Brief' },
  { id: 's2', kind: 'p', text: 'This document was authored **100% locally** in the browser with zero server uploads.' },
  { id: 's3', kind: 'h2', text: 'Key Highlights' },
  { id: 's4', kind: 'bullets', text: 'Client-side PDF generation with selectable text\nInline **bold**, *italic*, and `monospace` styling\nEmbedded PNG and JPEG images with captions' },
  { id: 's5', kind: 'quote', text: 'Privacy-first tools should feel effortless and fast.' },
];

async function renderCreatorPdf(
  title: string,
  blocks: DocBlock[],
  opts: { landscape: boolean; pageNumbers: boolean },
): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  if (title.trim()) doc.setTitle(title.trim());

  const fonts: Record<Style, PDFFont> = {
    reg: await doc.embedFont(StandardFonts.Helvetica),
    bold: await doc.embedFont(StandardFonts.HelveticaBold),
    italic: await doc.embedFont(StandardFonts.HelveticaOblique),
    mono: await doc.embedFont(StandardFonts.Courier),
  };

  const [W, H] = opts.landscape ? [841.89, 595.28] : [595.28, 841.89];
  const M = 54;
  const maxWidth = W - 2 * M;
  const ink = rgb(0.11, 0.12, 0.14);
  const muted = rgb(0.42, 0.44, 0.48);

  let page = doc.addPage([W, H]);
  let y = H - M;

  const ensure = (needed: number) => {
    if (y - needed < M) {
      page = doc.addPage([W, H]);
      y = H - M;
    }
  };

  const wrapRuns = (runs: Run[], size: number, width: number, base: Style = 'reg') => {
    const lines: { text: string; font: PDFFont; x: number }[][] = [[]];
    let x = 0;
    for (const run of runs) {
      const font = fonts[run.style === 'reg' ? base : run.style];
      for (const word of safeText(run.text).split(/(\s+)/)) {
        if (!word) continue;
        if (/^\s+$/.test(word)) {
          if (x > 0) x += font.widthOfTextAtSize(' ', size);
          continue;
        }
        const w = font.widthOfTextAtSize(word, size);
        if (x + w > width && x > 0) {
          lines.push([]);
          x = 0;
        }
        lines[lines.length - 1].push({ text: word, font, x });
        x += w;
      }
    }
    return lines;
  };

  const drawLines = (
    lines: ReturnType<typeof wrapRuns>,
    size: number,
    x0: number,
    lead: number,
    color = ink,
  ) => {
    for (const line of lines) {
      ensure(lead);
      y -= lead;
      for (const piece of line) {
        page.drawText(piece.text, { x: x0 + piece.x, y, size, font: piece.font, color });
      }
    }
  };

  for (const block of blocks) {
    if (block.kind === 'hr') {
      ensure(20);
      y -= 10;
      page.drawLine({ start: { x: M, y }, end: { x: W - M, y }, thickness: 0.7, color: muted });
      y -= 10;
      continue;
    }

    if (block.kind === 'image') {
      const embedded =
        block.mime === 'image/png' ? await doc.embedPng(block.bytes) : await doc.embedJpg(block.bytes);
      const scale = Math.min(1, maxWidth / embedded.width, 320 / embedded.height);
      const drawW = embedded.width * scale;
      const drawH = embedded.height * scale;
      const captionH = block.caption.trim() ? 18 : 0;
      ensure(drawH + captionH + 14);
      y -= 6;
      page.drawImage(embedded, {
        x: M + (maxWidth - drawW) / 2,
        y: y - drawH,
        width: drawW,
        height: drawH,
      });
      y -= drawH;
      if (block.caption.trim()) {
        const cap = safeText(block.caption.trim());
        const capW = fonts.italic.widthOfTextAtSize(cap, 9.5);
        y -= 14;
        page.drawText(cap, {
          x: M + Math.max(0, (maxWidth - capW) / 2),
          y,
          size: 9.5,
          font: fonts.italic,
          color: muted,
        });
      }
      y -= 10;
      continue;
    }

    if (block.kind === 'bullets') {
      const items = block.text.split('\n').map((l) => l.trim()).filter(Boolean);
      const size = 11;
      const lead = 16.5;
      y -= 4;
      for (const item of items) {
        const lines = wrapRuns(inline(item), size, maxWidth - 18, 'reg');
        ensure(lead);
        page.drawText('•', { x: M + 4, y: y - lead, size, font: fonts.reg, color: muted });
        drawLines(lines, size, M + 18, lead);
      }
      y -= 4;
      continue;
    }

    const size = block.kind === 'h1' ? 22 : block.kind === 'h2' ? 16 : 11;
    const lead = size * (block.kind.startsWith('h') ? 1.3 : 1.5);
    const base: Style = block.kind.startsWith('h') ? 'bold' : block.kind === 'quote' ? 'italic' : 'reg';
    y -= block.kind === 'h1' ? 12 : block.kind === 'h2' ? 9 : 4;

    if (block.kind === 'quote') {
      const startY = y;
      drawLines(wrapRuns(inline(block.text), size, maxWidth - 16, base), size, M + 14, lead, muted);
      page.drawLine({
        start: { x: M + 3, y: Math.min(startY, H - M) },
        end: { x: M + 3, y: y - 4 },
        thickness: 2,
        color: rgb(0.75, 0.78, 0.86),
      });
    } else {
      drawLines(wrapRuns(inline(block.text), size, maxWidth, base), size, M, lead);
    }
    y -= block.kind === 'p' ? 6 : 2;
  }

  if (opts.pageNumbers) {
    const pages = doc.getPages();
    pages.forEach((p, idx) => {
      const label = `${idx + 1} / ${pages.length}`;
      const w = fonts.reg.widthOfTextAtSize(label, 9);
      p.drawText(label, { x: (W - w) / 2, y: 26, size: 9, font: fonts.reg, color: muted });
    });
  }

  return doc.save();
}

export function CreatePdf() {
  const [title, setTitle] = useState('Untitled Document');
  const [blocks, setBlocks] = useState<DocBlock[]>(SAMPLE_BLOCKS);
  const [orient, setOrient] = useState<'portrait' | 'landscape'>('portrait');
  const [pageNumbers, setPageNumbers] = useState(true);
  const [preview, setPreview] = useState<string>();
  const [error, setError] = useState<string>();
  const [done, setDone] = useState<string>();
  const [busy, setBusy] = useState(false);
  const imgInput = useRef<HTMLInputElement>(null);

  const allText = blocks
    .map((b) => (b.kind === 'image' ? b.caption : b.kind === 'hr' ? '' : b.text))
    .join(' ');
  const bad = unsupportedChars(allText.replace(/[\n\r\t]/g, ''));

  useEffect(() => {
    let alive = true;
    const t = setTimeout(async () => {
      try {
        const bytes = await renderCreatorPdf(title, blocks, {
          landscape: orient === 'landscape',
          pageNumbers,
        });
        const doc = await openPdf(bytes);
        const canvas = await renderPage(doc, 1, { width: 520 });
        void doc.loadingTask.destroy();
        if (alive) {
          setPreview(canvas.toDataURL('image/jpeg', 0.85));
          setError(undefined);
        }
      } catch (e) {
        if (alive) setError((e as Error).message);
      }
    }, 280);
    return () => {
      alive = false;
      clearTimeout(t);
    };
  }, [title, blocks, orient, pageNumbers]);

  const addBlock = (kind: 'h1' | 'h2' | 'p' | 'bullets' | 'quote' | 'hr') => {
    if (kind === 'hr') {
      setBlocks((cur) => [...cur, { id: uid(), kind: 'hr' }]);
      return;
    }
    const defaults: Record<typeof kind, string> = {
      h1: 'Section Title',
      h2: 'Subheading',
      p: 'Write your paragraph here…',
      bullets: 'First item\nSecond item',
      quote: 'Highlighted quote…',
    };
    setBlocks((cur) => [...cur, { id: uid(), kind, text: defaults[kind] }]);
  };

  const handleImagePick = async (file: File | undefined) => {
    if (!file) return;
    const mime = file.type === 'image/png' ? 'image/png' : 'image/jpeg';
    const bytes = await readBytes(file);
    const previewUrl = URL.createObjectURL(file);
    setBlocks((cur) => [
      ...cur,
      { id: uid(), kind: 'image', name: file.name, mime, bytes, previewUrl, caption: baseName(file.name) },
    ]);
  };

  const moveBlock = (index: number, delta: -1 | 1) => {
    setBlocks((cur) => {
      const target = index + delta;
      if (target < 0 || target >= cur.length) return cur;
      const next = [...cur];
      const [item] = next.splice(index, 1);
      next.splice(target, 0, item);
      return next;
    });
  };

  const updateBlock = (id: string, patch: Partial<DocBlock>) => {
    setBlocks((cur) => cur.map((b) => (b.id === id ? ({ ...b, ...patch } as DocBlock) : b)));
  };

  const removeBlock = (id: string) => {
    setBlocks((cur) => cur.filter((b) => b.id !== id));
  };

  const exportPdf = async () => {
    setBusy(true);
    try {
      const bytes = await renderCreatorPdf(title, blocks, {
        landscape: orient === 'landscape',
        pageNumbers,
      });
      const outName = `${(title.trim() || 'document').toLowerCase().replace(/[^a-z0-9]+/g, '-')}.pdf`;
      download(bytes, outName);
      const doc = await openPdf(bytes);
      const pages = doc.numPages;
      void doc.loadingTask.destroy();
      setDone(`${pages} page(s) · ${formatBytes(bytes.length)} · ${outName}`);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_minmax(0,420px)]">
      <div className="space-y-4">
        <div className="flex flex-wrap items-end gap-4 rounded-2xl border border-line bg-surface p-4">
          <Field label="Document Title">
            <input
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              className={`${inputCls} w-56`}
              placeholder="Document title"
            />
          </Field>

          <Group label="Orientation">
            <Segmented
              id="create-orient"
              value={orient}
              onChange={setOrient}
              options={[
                { value: 'portrait', label: 'Portrait' },
                { value: 'landscape', label: 'Landscape' },
              ]}
            />
          </Group>

          <Group label="Page #">
            <Segmented
              id="create-pnums"
              value={pageNumbers ? 'yes' : 'no'}
              onChange={(v) => setPageNumbers(v === 'yes')}
              options={[
                { value: 'yes', label: 'Show' },
                { value: 'no', label: 'Hide' },
              ]}
            />
          </Group>

          <Button className="ml-auto" busy={busy} disabled={blocks.length === 0} onClick={exportPdf}>
            Export PDF
          </Button>
        </div>

        <div className="flex flex-wrap gap-2">
          <Button variant="ghost" onClick={() => addBlock('h1')}><Plus className="size-3.5" />H1</Button>
          <Button variant="ghost" onClick={() => addBlock('h2')}><Plus className="size-3.5" />H2</Button>
          <Button variant="ghost" onClick={() => addBlock('p')}><Plus className="size-3.5" />Paragraph</Button>
          <Button variant="ghost" onClick={() => addBlock('bullets')}><Plus className="size-3.5" />Bullets</Button>
          <Button variant="ghost" onClick={() => addBlock('quote')}><Plus className="size-3.5" />Quote</Button>
          <Button variant="ghost" onClick={() => addBlock('hr')}><Plus className="size-3.5" />Divider</Button>
          <Button variant="ghost" onClick={() => imgInput.current?.click()}>
            <ImagePlus className="size-3.5" />Image
          </Button>
          <input
            ref={imgInput}
            type="file"
            hidden
            accept="image/png,image/jpeg,.png,.jpg,.jpeg"
            onChange={(e) => {
              void handleImagePick(e.target.files?.[0]);
              e.target.value = '';
            }}
          />
        </div>

        <div className="space-y-3">
          {blocks.map((block, index) => (
            <div key={block.id} className="rounded-2xl border border-line bg-surface p-3.5">
              <div className="mb-2 flex items-center gap-2 text-[12px] font-medium text-muted">
                <span className="uppercase tracking-wider">{block.kind}</span>
                <div className="ml-auto flex items-center gap-1">
                  <button
                    type="button"
                    onClick={() => moveBlock(index, -1)}
                    disabled={index === 0}
                    aria-label="Move block up"
                    className="rounded-lg p-1 hover:bg-surface-2 disabled:opacity-30"
                  >
                    <ArrowUp className="size-3.5" />
                  </button>
                  <button
                    type="button"
                    onClick={() => moveBlock(index, 1)}
                    disabled={index === blocks.length - 1}
                    aria-label="Move block down"
                    className="rounded-lg p-1 hover:bg-surface-2 disabled:opacity-30"
                  >
                    <ArrowDown className="size-3.5" />
                  </button>
                  <button
                    type="button"
                    onClick={() => removeBlock(block.id)}
                    aria-label="Remove block"
                    className="rounded-lg p-1 text-rose-400 hover:bg-surface-2"
                  >
                    <Trash2 className="size-3.5" />
                  </button>
                </div>
              </div>

              {block.kind === 'hr' && <hr className="border-line-strong" />}

              {block.kind === 'image' && (
                <div className="flex flex-wrap items-center gap-3">
                  <img src={block.previewUrl} alt={block.name} className="h-16 w-16 rounded-lg object-cover" />
                  <input
                    value={block.caption}
                    onChange={(e) => updateBlock(block.id, { caption: e.target.value })}
                    placeholder="Image caption (optional)"
                    className={`${inputCls} flex-1`}
                  />
                </div>
              )}

              {(block.kind === 'h1' || block.kind === 'h2') && (
                <input
                  value={block.text}
                  onChange={(e) => updateBlock(block.id, { text: e.target.value })}
                  className={inputCls}
                />
              )}

              {(block.kind === 'p' || block.kind === 'bullets' || block.kind === 'quote') && (
                <textarea
                  value={block.text}
                  onChange={(e) => updateBlock(block.id, { text: e.target.value })}
                  rows={block.kind === 'bullets' ? 3 : 2}
                  className={`${inputCls} resize-y font-mono text-[13px]`}
                />
              )}
            </div>
          ))}
        </div>

        {bad.length > 0 && (
          <p className="text-[13px] text-amber-400">
            The built-in PDF fonts can’t draw {bad.slice(0, 4).join(' ')} — those characters will show as “?”.
          </p>
        )}
        <ErrorNote error={error} />
        <Done show={!!done} title="PDF created — downloading" detail={done} onAgain={() => setDone(undefined)} />
      </div>

      <PreviewPane url={preview} />
    </div>
  );
}
