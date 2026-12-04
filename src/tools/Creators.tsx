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
            <input dir="auto"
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
          <Button variant="secondary" onClick={() => addBlock('h1')}><Plus className="size-3.5" />H1</Button>
          <Button variant="secondary" onClick={() => addBlock('h2')}><Plus className="size-3.5" />H2</Button>
          <Button variant="secondary" onClick={() => addBlock('p')}><Plus className="size-3.5" />Paragraph</Button>
          <Button variant="secondary" onClick={() => addBlock('bullets')}><Plus className="size-3.5" />Bullets</Button>
          <Button variant="secondary" onClick={() => addBlock('quote')}><Plus className="size-3.5" />Quote</Button>
          <Button variant="secondary" onClick={() => addBlock('hr')}><Plus className="size-3.5" />Divider</Button>
          <Button variant="secondary" onClick={() => imgInput.current?.click()}>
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
                    className="rounded-lg p-1 text-danger hover:bg-surface-2"
                  >
                    <Trash2 className="size-3.5" />
                  </button>
                </div>
              </div>

              {block.kind === 'hr' && <hr className="border-line-strong" />}

              {block.kind === 'image' && (
                <div className="flex flex-wrap items-center gap-3">
                  <img src={block.previewUrl} alt={block.name} className="h-16 w-16 rounded-lg object-cover" />
                  <input dir="auto"
                    value={block.caption}
                    onChange={(e) => updateBlock(block.id, { caption: e.target.value })}
                    placeholder="Image caption (optional)"
                    className={`${inputCls} flex-1`}
                  />
                </div>
              )}

              {(block.kind === 'h1' || block.kind === 'h2') && (
                <input dir="auto"
                  value={block.text}
                  onChange={(e) => updateBlock(block.id, { text: e.target.value })}
                  className={inputCls}
                />
              )}

              {(block.kind === 'p' || block.kind === 'bullets' || block.kind === 'quote') && (
                <textarea dir="auto"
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
          <p className="text-[13px] text-warning">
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

// ---------- Resume Builder ----------

type ResumeTemplate = 'modern' | 'classic' | 'minimal';

interface ExperienceItem {
  id: string;
  company: string;
  role: string;
  dates: string;
  bullets: string;
}

interface EducationItem {
  id: string;
  school: string;
  degree: string;
  dates: string;
  details: string;
}

interface ResumeData {
  name: string;
  role: string;
  email: string;
  phone: string;
  location: string;
  website: string;
  summary: string;
  experience: ExperienceItem[];
  education: EducationItem[];
  skills: string;
}

const DEFAULT_RESUME: ResumeData = {
  name: 'Aarav Mehta',
  role: 'Senior Frontend Engineer',
  email: 'aarav.mehta@example.com',
  phone: '+91 98765 43210',
  location: 'Bengaluru, India',
  website: 'github.com/aaravmehta',
  summary:
    'Frontend engineer with 6+ years of experience building privacy-first web applications, local-first document tools, and accessible design systems in TypeScript and React.',
  experience: [
    {
      id: 'exp-1',
      company: 'Inkgraft Labs',
      role: 'Staff Frontend Engineer',
      dates: '2023 – Present',
      bullets:
        'Architected 100% client-side PDF editing and OCR pipelines using WebAssembly and Canvas.\nReduced bundle load time by 42% with route-level code splitting and self-hosted workers.',
    },
    {
      id: 'exp-2',
      company: 'Verve Systems',
      role: 'Frontend Engineer',
      dates: '2020 – 2023',
      bullets:
        'Led migration of core dashboard to React 18 and strict TypeScript.\nBuilt reusable accessible form and table primitives used across 14 product modules.',
    },
  ],
  education: [
    {
      id: 'edu-1',
      school: 'National Institute of Technology',
      degree: 'B.Tech in Computer Science',
      dates: '2016 – 2020',
      details: 'CGPA: 8.9 / 10 · Focus on Human-Computer Interaction and Compilers',
    },
  ],
  skills: 'TypeScript, React, Tailwind CSS, WebAssembly, PDF-lib, Canvas API, Accessibility, Vite',
};

function wrapPlainText(text: string, font: PDFFont, size: number, maxWidth: number): string[] {
  const words = safeText(text).split(/\s+/).filter(Boolean);
  const lines: string[] = [];
  let current = '';
  for (const word of words) {
    const candidate = current ? `${current} ${word}` : word;
    if (font.widthOfTextAtSize(candidate, size) > maxWidth && current) {
      lines.push(current);
      current = word;
    } else {
      current = candidate;
    }
  }
  if (current) lines.push(current);
  return lines.length > 0 ? lines : [''];
}

async function renderResumePdf(data: ResumeData, template: ResumeTemplate): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  if (data.name.trim()) doc.setTitle(`${data.name.trim()} — Resume`);

  const useSerif = template === 'classic';
  const reg = await doc.embedFont(useSerif ? StandardFonts.TimesRoman : StandardFonts.Helvetica);
  const bold = await doc.embedFont(useSerif ? StandardFonts.TimesRomanBold : StandardFonts.HelveticaBold);
  const italic = await doc.embedFont(useSerif ? StandardFonts.TimesRomanItalic : StandardFonts.HelveticaOblique);

  const [W, H] = [595.28, 841.89];
  const M = template === 'minimal' ? 54 : 46;
  const maxW = W - 2 * M;

  const ink = rgb(0.11, 0.12, 0.14);
  const muted = rgb(0.4, 0.43, 0.48);
  const accent =
    template === 'modern'
      ? rgb(0.13, 0.36, 0.66)
      : template === 'classic'
        ? rgb(0.16, 0.16, 0.18)
        : rgb(0.32, 0.35, 0.4);
  const ruleColor = template === 'modern' ? rgb(0.82, 0.87, 0.94) : rgb(0.82, 0.83, 0.86);

  let page = doc.addPage([W, H]);
  let y = H - M;

  const ensure = (needed: number) => {
    if (y - needed < M) {
      page = doc.addPage([W, H]);
      y = H - M;
    }
  };

  if (template === 'modern') {
    page.drawRectangle({ x: 0, y: H - 10, width: W, height: 10, color: accent });
  }

  // Header
  const nameText = safeText(data.name.trim() || 'Your Name');
  const nameSize = template === 'minimal' ? 21 : 23;
  const nameW = bold.widthOfTextAtSize(nameText, nameSize);
  const nameX = template === 'classic' ? Math.max(M, (W - nameW) / 2) : M;
  y -= nameSize;
  page.drawText(nameText, { x: nameX, y, size: nameSize, font: bold, color: ink });

  if (data.role.trim()) {
    const roleText = safeText(data.role.trim());
    const roleSize = 11.5;
    const roleW = reg.widthOfTextAtSize(roleText, roleSize);
    const roleX = template === 'classic' ? Math.max(M, (W - roleW) / 2) : M;
    y -= 16;
    page.drawText(roleText, {
      x: roleX,
      y,
      size: roleSize,
      font: template === 'classic' ? italic : reg,
      color: template === 'modern' ? accent : muted,
    });
  }

  const contactParts = [data.email, data.phone, data.location, data.website]
    .map((s) => s.trim())
    .filter(Boolean);
  if (contactParts.length > 0) {
    const contactText = safeText(contactParts.join('  •  '));
    const contactLines = wrapPlainText(contactText, reg, 9.5, maxW);
    for (const line of contactLines) {
      y -= 14;
      const cw = reg.widthOfTextAtSize(line, 9.5);
      const cx = template === 'classic' ? Math.max(M, (W - cw) / 2) : M;
      page.drawText(line, { x: cx, y, size: 9.5, font: reg, color: muted });
    }
  }

  y -= 10;
  page.drawLine({
    start: { x: M, y },
    end: { x: W - M, y },
    thickness: template === 'modern' ? 1.2 : 0.7,
    color: template === 'modern' ? accent : ruleColor,
  });

  const drawSectionHeading = (label: string) => {
    ensure(28);
    y -= template === 'minimal' ? 18 : 15;
    const title = template === 'minimal' || template === 'modern' ? label.toUpperCase() : label;
    const size = template === 'minimal' ? 9.5 : 11;
    page.drawText(title, { x: M, y, size, font: bold, color: accent });
    if (template !== 'minimal') {
      y -= 4;
      page.drawLine({ start: { x: M, y }, end: { x: W - M, y }, thickness: 0.6, color: ruleColor });
    }
    y -= 6;
  };

  // Summary
  if (data.summary.trim()) {
    drawSectionHeading('Summary');
    for (const line of wrapPlainText(data.summary.trim(), reg, 10, maxW)) {
      ensure(14);
      y -= 14;
      page.drawText(line, { x: M, y, size: 10, font: reg, color: ink });
    }
  }

  // Experience
  if (data.experience.length > 0) {
    drawSectionHeading('Experience');
    for (const exp of data.experience) {
      ensure(34);
      y -= 13;
      const leftTitle = safeText(`${exp.role || 'Role'}${exp.company ? ` · ${exp.company}` : ''}`);
      page.drawText(leftTitle, { x: M, y, size: 10.5, font: bold, color: ink });

      if (exp.dates.trim()) {
        const dText = safeText(exp.dates.trim());
        const dW = italic.widthOfTextAtSize(dText, 9.5);
        page.drawText(dText, { x: W - M - dW, y, size: 9.5, font: italic, color: muted });
      }

      const bullets = exp.bullets
        .split('\n')
        .map((b) => b.trim())
        .filter(Boolean);
      for (const bullet of bullets) {
        const lines = wrapPlainText(bullet, reg, 9.8, maxW - 14);
        lines.forEach((line, idx) => {
          ensure(13.5);
          y -= 13.5;
          if (idx === 0) {
            page.drawText('•', { x: M + 3, y, size: 9.8, font: reg, color: muted });
          }
          page.drawText(line, { x: M + 14, y, size: 9.8, font: reg, color: ink });
        });
      }
      y -= 4;
    }
  }

  // Education
  if (data.education.length > 0) {
    drawSectionHeading('Education');
    for (const edu of data.education) {
      ensure(28);
      y -= 13;
      const leftTitle = safeText(`${edu.degree || 'Degree'}${edu.school ? ` · ${edu.school}` : ''}`);
      page.drawText(leftTitle, { x: M, y, size: 10.5, font: bold, color: ink });

      if (edu.dates.trim()) {
        const dText = safeText(edu.dates.trim());
        const dW = italic.widthOfTextAtSize(dText, 9.5);
        page.drawText(dText, { x: W - M - dW, y, size: 9.5, font: italic, color: muted });
      }

      if (edu.details.trim()) {
        for (const line of wrapPlainText(edu.details.trim(), reg, 9.5, maxW)) {
          ensure(13);
          y -= 13;
          page.drawText(line, { x: M, y, size: 9.5, font: reg, color: muted });
        }
      }
      y -= 4;
    }
  }

  // Skills
  if (data.skills.trim()) {
    drawSectionHeading('Skills');
    for (const line of wrapPlainText(data.skills.trim(), reg, 10, maxW)) {
      ensure(14);
      y -= 14;
      page.drawText(line, { x: M, y, size: 10, font: reg, color: ink });
    }
  }

  return doc.save();
}

function escapeLatex(value: string): string {
  return value
    .replace(/\\/g, '\\textbackslash{}')
    .replace(/([&%$#_{}])/g, '\\$1')
    .replace(/~/g, '\\textasciitilde{}')
    .replace(/\^/g, '\\textasciicircum{}');
}

function buildResumeLatex(data: ResumeData, template: ResumeTemplate): string {
  const contact = [data.email, data.phone, data.location, data.website]
    .map((s) => s.trim())
    .filter(Boolean)
    .map(escapeLatex)
    .join(' $\\cdot$ ');

  const fontPkg = template === 'classic' ? '\\usepackage{mathptmx}' : '\\usepackage[default]{lato}';
  const headerAlign = template === 'classic' ? '\\begin{center}' : '\\begin{flushleft}';
  const headerEnd = template === 'classic' ? '\\end{center}' : '\\end{flushleft}';

  const expTex = data.experience
    .map((exp) => {
      const bullets = exp.bullets
        .split('\n')
        .map((b) => b.trim())
        .filter(Boolean)
        .map((b) => `  \\item ${escapeLatex(b)}`)
        .join('\n');
      return `\\textbf{${escapeLatex(exp.role)}} --- ${escapeLatex(exp.company)} \\hfill \\textit{${escapeLatex(exp.dates)}}
\\begin{itemize}[leftmargin=1.4em, itemsep=2pt, topsep=3pt]
${bullets || '  \\item '}
\\end{itemize}`;
    })
    .join('\n\n');

  const eduTex = data.education
    .map(
      (edu) =>
        `\\textbf{${escapeLatex(edu.degree)}} --- ${escapeLatex(edu.school)} \\hfill \\textit{${escapeLatex(edu.dates)}}${
          edu.details.trim() ? `\n\\\\ {\\small ${escapeLatex(edu.details.trim())}}` : ''
        }`,
    )
    .join('\n\n');

  return `% Generated by inkgraft Resume Builder (${template} template)
\\documentclass[11pt,a4paper]{article}
\\usepackage[margin=0.7in]{geometry}
\\usepackage[T1]{fontenc}
${fontPkg}
\\usepackage{enumitem}
\\usepackage{titlesec}
\\usepackage[hidelinks]{hyperref}
\\pagestyle{empty}

\\titleformat{\\section}{\\large\\bfseries\\uppercase}{}{0em}{}[\\titlerule]
\\titlespacing*{\\section}{0pt}{10pt}{6pt}

\\begin{document}

${headerAlign}
  {\\LARGE\\bfseries ${escapeLatex(data.name.trim() || 'Your Name')}}\\\\[4pt]
  ${data.role.trim() ? `{\\large ${escapeLatex(data.role.trim())}}\\\\[4pt]\n` : ''}${contact ? `  {\\small ${contact}}` : ''}
${headerEnd}

${data.summary.trim() ? `\\section*{Summary}\n${escapeLatex(data.summary.trim())}\n` : ''}
${data.experience.length > 0 ? `\\section*{Experience}\n${expTex}\n` : ''}
${data.education.length > 0 ? `\\section*{Education}\n${eduTex}\n` : ''}
${data.skills.trim() ? `\\section*{Skills}\n${escapeLatex(data.skills.trim())}\n` : ''}

\\end{document}
`;
}

export function ResumeBuilder() {
  const [template, setTemplate] = useState<ResumeTemplate>('modern');
  const [data, setData] = useState<ResumeData>(DEFAULT_RESUME);
  const [preview, setPreview] = useState<string>();
  const [error, setError] = useState<string>();
  const [done, setDone] = useState<string>();
  const [busy, setBusy] = useState(false);

  const allText = [
    data.name,
    data.role,
    data.email,
    data.phone,
    data.location,
    data.website,
    data.summary,
    data.skills,
    ...data.experience.flatMap((e) => [e.company, e.role, e.dates, e.bullets]),
    ...data.education.flatMap((e) => [e.school, e.degree, e.dates, e.details]),
  ].join(' ');
  const bad = unsupportedChars(allText.replace(/[\n\r\t]/g, ''));

  useEffect(() => {
    let alive = true;
    const t = setTimeout(async () => {
      try {
        const bytes = await renderResumePdf(data, template);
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
    }, 260);
    return () => {
      alive = false;
      clearTimeout(t);
    };
  }, [data, template]);

  const slug = (data.name.trim() || 'resume').toLowerCase().replace(/[^a-z0-9]+/g, '-');

  const exportPdf = async () => {
    setBusy(true);
    try {
      const bytes = await renderResumePdf(data, template);
      const outName = `${slug}-resume.pdf`;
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

  const exportTex = () => {
    const tex = buildResumeLatex(data, template);
    const outName = `${slug}-resume.tex`;
    download(new Blob([tex], { type: 'application/x-tex;charset=utf-8' }), outName, 'application/x-tex');
    setDone(`LaTeX source · ${formatBytes(tex.length)} · ${outName}`);
  };

  return (
    <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_minmax(0,420px)]">
      <div className="space-y-5">
        <div className="flex flex-wrap items-end gap-4 rounded-2xl border border-line bg-surface p-4">
          <Group label="Template">
            <Segmented
              id="resume-tpl"
              value={template}
              onChange={setTemplate}
              options={[
                { value: 'modern', label: 'Modern' },
                { value: 'classic', label: 'Classic' },
                { value: 'minimal', label: 'Minimal' },
              ]}
            />
          </Group>

          <div className="ml-auto flex flex-wrap gap-2">
            <Button variant="secondary" onClick={exportTex}>Export .tex</Button>
            <Button busy={busy} onClick={exportPdf}>Export PDF</Button>
          </div>
        </div>

        {/* Header */}
        <div className="space-y-3 rounded-2xl border border-line bg-surface p-4">
          <h3 className="text-[13px] font-semibold uppercase tracking-wider text-muted">Header</h3>
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label="Full Name">
              <input dir="auto" value={data.name} onChange={(e) => setData({ ...data, name: e.target.value })} className={inputCls} />
            </Field>
            <Field label="Role / Title">
              <input dir="auto" value={data.role} onChange={(e) => setData({ ...data, role: e.target.value })} className={inputCls} />
            </Field>
            <Field label="Email">
              <input dir="auto" value={data.email} onChange={(e) => setData({ ...data, email: e.target.value })} className={inputCls} />
            </Field>
            <Field label="Phone">
              <input dir="auto" value={data.phone} onChange={(e) => setData({ ...data, phone: e.target.value })} className={inputCls} />
            </Field>
            <Field label="Location">
              <input dir="auto" value={data.location} onChange={(e) => setData({ ...data, location: e.target.value })} className={inputCls} />
            </Field>
            <Field label="Website / GitHub">
              <input dir="auto" value={data.website} onChange={(e) => setData({ ...data, website: e.target.value })} className={inputCls} />
            </Field>
          </div>
        </div>

        {/* Summary */}
        <div className="space-y-2 rounded-2xl border border-line bg-surface p-4">
          <h3 className="text-[13px] font-semibold uppercase tracking-wider text-muted">Summary</h3>
          <textarea dir="auto"
            value={data.summary}
            onChange={(e) => setData({ ...data, summary: e.target.value })}
            rows={3}
            className={`${inputCls} resize-y`}
          />
        </div>

        {/* Experience */}
        <div className="space-y-3 rounded-2xl border border-line bg-surface p-4">
          <div className="flex items-center justify-between">
            <h3 className="text-[13px] font-semibold uppercase tracking-wider text-muted">Experience</h3>
            <Button
              variant="secondary"
              onClick={() =>
                setData({
                  ...data,
                  experience: [
                    ...data.experience,
                    { id: uid(), company: '', role: '', dates: '', bullets: '' },
                  ],
                })
              }
            >
              <Plus className="size-3.5" />Add role
            </Button>
          </div>

          {data.experience.map((exp) => (
            <div key={exp.id} className="space-y-2.5 rounded-xl border border-line bg-bg p-3">
              <div className="flex items-center justify-between gap-2">
                <input dir="auto"
                  value={exp.role}
                  onChange={(e) =>
                    setData({
                      ...data,
                      experience: data.experience.map((x) => (x.id === exp.id ? { ...x, role: e.target.value } : x)),
                    })
                  }
                  placeholder="Role"
                  className={`${inputCls} flex-1`}
                />
                <button
                  type="button"
                  onClick={() =>
                    setData({ ...data, experience: data.experience.filter((x) => x.id !== exp.id) })
                  }
                  aria-label="Remove experience"
                  className="rounded-lg p-1.5 text-danger hover:bg-surface-2"
                >
                  <Trash2 className="size-4" />
                </button>
              </div>
              <div className="grid gap-2 sm:grid-cols-2">
                <input dir="auto"
                  value={exp.company}
                  onChange={(e) =>
                    setData({
                      ...data,
                      experience: data.experience.map((x) => (x.id === exp.id ? { ...x, company: e.target.value } : x)),
                    })
                  }
                  placeholder="Company"
                  className={inputCls}
                />
                <input dir="auto"
                  value={exp.dates}
                  onChange={(e) =>
                    setData({
                      ...data,
                      experience: data.experience.map((x) => (x.id === exp.id ? { ...x, dates: e.target.value } : x)),
                    })
                  }
                  placeholder="Dates (e.g. 2022 – Present)"
                  className={inputCls}
                />
              </div>
              <textarea dir="auto"
                value={exp.bullets}
                onChange={(e) =>
                  setData({
                    ...data,
                    experience: data.experience.map((x) => (x.id === exp.id ? { ...x, bullets: e.target.value } : x)),
                  })
                }
                rows={3}
                placeholder="One achievement bullet per line…"
                className={`${inputCls} resize-y text-[13px]`}
              />
            </div>
          ))}
        </div>

        {/* Education */}
        <div className="space-y-3 rounded-2xl border border-line bg-surface p-4">
          <div className="flex items-center justify-between">
            <h3 className="text-[13px] font-semibold uppercase tracking-wider text-muted">Education</h3>
            <Button
              variant="secondary"
              onClick={() =>
                setData({
                  ...data,
                  education: [
                    ...data.education,
                    { id: uid(), school: '', degree: '', dates: '', details: '' },
                  ],
                })
              }
            >
              <Plus className="size-3.5" />Add education
            </Button>
          </div>

          {data.education.map((edu) => (
            <div key={edu.id} className="space-y-2.5 rounded-xl border border-line bg-bg p-3">
              <div className="flex items-center justify-between gap-2">
                <input dir="auto"
                  value={edu.degree}
                  onChange={(e) =>
                    setData({
                      ...data,
                      education: data.education.map((x) => (x.id === edu.id ? { ...x, degree: e.target.value } : x)),
                    })
                  }
                  placeholder="Degree"
                  className={`${inputCls} flex-1`}
                />
                <button
                  type="button"
                  onClick={() =>
                    setData({ ...data, education: data.education.filter((x) => x.id !== edu.id) })
                  }
                  aria-label="Remove education"
                  className="rounded-lg p-1.5 text-danger hover:bg-surface-2"
                >
                  <Trash2 className="size-4" />
                </button>
              </div>
              <div className="grid gap-2 sm:grid-cols-2">
                <input dir="auto"
                  value={edu.school}
                  onChange={(e) =>
                    setData({
                      ...data,
                      education: data.education.map((x) => (x.id === edu.id ? { ...x, school: e.target.value } : x)),
                    })
                  }
                  placeholder="School / University"
                  className={inputCls}
                />
                <input dir="auto"
                  value={edu.dates}
                  onChange={(e) =>
                    setData({
                      ...data,
                      education: data.education.map((x) => (x.id === edu.id ? { ...x, dates: e.target.value } : x)),
                    })
                  }
                  placeholder="Dates"
                  className={inputCls}
                />
              </div>
              <input dir="auto"
                value={edu.details}
                onChange={(e) =>
                  setData({
                    ...data,
                    education: data.education.map((x) => (x.id === edu.id ? { ...x, details: e.target.value } : x)),
                  })
                }
                placeholder="GPA, honors, or coursework (optional)"
                className={inputCls}
              />
            </div>
          ))}
        </div>

        {/* Skills */}
        <div className="space-y-2 rounded-2xl border border-line bg-surface p-4">
          <h3 className="text-[13px] font-semibold uppercase tracking-wider text-muted">Skills</h3>
          <input dir="auto"
            value={data.skills}
            onChange={(e) => setData({ ...data, skills: e.target.value })}
            placeholder="Comma-separated skills…"
            className={inputCls}
          />
        </div>

        {bad.length > 0 && (
          <p className="text-[13px] text-warning">
            The built-in PDF fonts can’t draw {bad.slice(0, 4).join(' ')} — those characters will show as “?”.
          </p>
        )}
        <ErrorNote error={error} />
        <Done show={!!done} title="Exported — downloading" detail={done} onAgain={() => setDone(undefined)} />
      </div>

      <PreviewPane url={preview} />
    </div>
  );
}
