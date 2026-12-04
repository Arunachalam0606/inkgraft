import { useEffect, useState } from 'react';
import { Copy } from 'lucide-react';
import type { PDFDocumentProxy } from 'pdfjs-dist';
import { Button, Done, Dropzone, ErrorNote, FileChip, Group, Segmented } from '../components/ui';
import { PreviewPane, useSinglePdf } from '../components/pages';
import { baseName, download, formatBytes, openPdf, renderPage } from '../lib/pdf';
import { inline, parseCsv, parseMarkdown, render, textBlocks, type Block } from '../lib/compose';
import { unsupportedChars } from '../lib/ops';

type Kind = 'txt' | 'md' | 'html' | 'csv';
const META: Record<Kind, { accept: string; label: string; sample: string; out: string }> = {
  txt: { accept: '.txt,text/plain', label: 'a .txt file', out: 'text.pdf', sample: 'Meeting notes — 26 Nov 2026\n\nAttendees: Sam, Priya\n\n1. Renew the support contract for November.\n2. Send the bill by Friday.' },
  md: { accept: '.md,.markdown,text/markdown', label: 'a Markdown file', out: 'document.pdf', sample: '# Project update\n\nThe **Scan Editor** now clones letters from the scan.\n\n## Next\n\n- Camera scanner\n- GST invoice\n  - CGST / SGST split\n\n> Everything runs on your device.\n\n| Tool | Status |\n|---|---|\n| Merge | Ready |\n| OCR | Ready |' },
  html: { accept: '.html,.htm,text/html', label: 'an HTML file', out: 'page.pdf', sample: '<h1>Receipt</h1><p>Thank you for your <b>payment</b>.</p><ul><li>Plan: Pro</li><li>Paid: Rs. 1,200</li></ul><table><tr><th>Item</th><th>Amount</th></tr><tr><td>Pro plan</td><td>1,200</td></tr></table>' },
  csv: { accept: '.csv,text/csv', label: 'a CSV file', out: 'table.pdf', sample: 'Date,Description,Amount\n2026-11-01,Office rent,"25,000"\n2026-11-05,Internet,1199\n2026-11-12,"Printer ink, black",850' },
};

/** HTML → blocks with DOMParser (it builds an inert document: no scripts run, nothing loads). */
function htmlBlocks(html: string): Block[] {
  const doc = new DOMParser().parseFromString(html, 'text/html');
  const out: Block[] = [];
  const runsOf = (el: Element) => {
    let md = '';
    el.childNodes.forEach((n) => {
      if (n.nodeType === 3) md += n.textContent;
      else if (n instanceof Element) {
        const t = n.textContent ?? '';
        md += /^(B|STRONG)$/.test(n.tagName) ? `**${t}**` : /^(I|EM)$/.test(n.tagName) ? `*${t}*` : n.tagName === 'CODE' ? `\`${t}\`` : n.tagName === 'A' && n.getAttribute('href') ? `${t} (${n.getAttribute('href')})` : n.tagName === 'BR' ? ' ' : t;
      }
    });
    return inline(md.replace(/\s+/g, ' ').trim());
  };
  const walk = (el: Element, depth = 0) => {
    for (const c of Array.from(el.children)) {
      const tag = c.tagName;
      if (/^(SCRIPT|STYLE|NOSCRIPT|TEMPLATE|HEAD)$/.test(tag)) continue;
      if (/^H[1-6]$/.test(tag)) out.push({ kind: tag === 'H1' ? 'h1' : tag === 'H2' ? 'h2' : 'h3', runs: runsOf(c) });
      else if (tag === 'P') out.push({ kind: 'p', runs: runsOf(c) });
      else if (tag === 'PRE') out.push({ kind: 'code', text: c.textContent ?? '' });
      else if (tag === 'BLOCKQUOTE') out.push({ kind: 'quote', runs: runsOf(c) });
      else if (tag === 'HR') out.push({ kind: 'hr' });
      else if (tag === 'UL' || tag === 'OL') Array.from(c.children).forEach((li, i) => { out.push({ kind: 'li', runs: runsOf(li), marker: tag === 'OL' ? `${i + 1}.` : '•', depth }); const sub = li.querySelector(':scope > ul, :scope > ol'); if (sub) walk(li, depth + 1); });
      else if (tag === 'TABLE') out.push({ kind: 'table', rows: Array.from(c.querySelectorAll('tr')).map((tr) => Array.from(tr.children).map((td) => (td.textContent ?? '').trim())), header: !!c.querySelector('th') });
      else if (c.children.length) walk(c, depth);
      else if (c.textContent?.trim()) out.push({ kind: 'p', runs: inline(c.textContent.trim()) });
    }
  };
  walk(doc.body);
  return out;
}

function blocksFor(kind: Kind, text: string): { blocks: Block[]; landscape: boolean; mono: boolean } {
  if (kind === 'md') return { blocks: parseMarkdown(text), landscape: false, mono: false };
  if (kind === 'html') return { blocks: htmlBlocks(text), landscape: false, mono: false };
  if (kind === 'csv') { const rows = parseCsv(text); return { blocks: [{ kind: 'table', rows, header: true }], landscape: Math.max(0, ...rows.map((r) => r.length)) > 6, mono: false }; }
  return { blocks: textBlocks(text), landscape: false, mono: true };
}

export function TextConvert({ kind }: { kind: Kind }) {
  const meta = META[kind];
  const [text, setText] = useState('');
  const [name, setName] = useState(meta.out);
  const [orient, setOrient] = useState<'auto' | 'portrait' | 'landscape'>('auto');
  const [preview, setPreview] = useState<string>();
  const [error, setError] = useState<string>();
  const [done, setDone] = useState<string>();
  const [busy, setBusy] = useState(false);
  const bad = unsupportedChars(text.replace(/[\n\r\t]/g, ''));

  const build = async () => {
    const b = blocksFor(kind, text);
    return render(b.blocks, { title: name.replace(/\.pdf$/, ''), landscape: orient === 'auto' ? b.landscape : orient === 'landscape', mono: b.mono });
  };
  useEffect(() => {
    if (!text.trim()) { setPreview(undefined); return; }
    let alive = true;
    const t = setTimeout(async () => {
      try { const doc = await openPdf(await build()); const c = await renderPage(doc, 1, { width: 520 }); void doc.loadingTask.destroy(); if (alive) { setPreview(c.toDataURL('image/jpeg', 0.85)); setError(undefined); } }
      catch (e) { if (alive) setError((e as Error).message); }
    }, 300);
    return () => { alive = false; clearTimeout(t); };
  }, [text, orient]); // eslint-disable-line react-hooks/exhaustive-deps

  const save = async () => {
    setBusy(true);
    try { const out = await build(); const n = name.endsWith('.pdf') ? name : `${name}.pdf`; download(out, n); setDone(`${(await openPdf(out)).numPages} page(s) · ${formatBytes(out.length)} · ${n}`); }
    catch (e) { setError((e as Error).message); } finally { setBusy(false); }
  };

  return (
    <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_minmax(0,420px)]">
      <div className="space-y-4">
        <Dropzone accept={meta.accept} label={`Drop ${meta.label}, or type below`} onFiles={async ([f]) => { setText(await f.text()); setName(f.name.replace(/\.[^.]+$/, '') + '.pdf'); setDone(undefined); }} />
        <div className="flex items-center justify-between">
          <span className="text-[13px] font-medium text-muted">Content</span>
          <button onClick={() => setText(meta.sample)} className="text-[12px] text-ink underline underline-offset-4">Try a sample</button>
        </div>
        <textarea dir="auto" value={text} onChange={(e) => setText(e.target.value)} spellCheck={false} aria-label="Content to convert"
          className="h-72 w-full resize-y rounded-2xl border border-line-strong bg-bg p-4 font-mono text-[13px] leading-relaxed outline-none focus:border-line-strong" placeholder={meta.sample.split('\n')[0]} />
        <div className="flex flex-wrap items-end gap-4">
          <Group label="Orientation"><Segmented id={`or-${kind}`} value={orient} onChange={setOrient} options={[{ value: 'auto', label: 'Auto' }, { value: 'portrait', label: 'Portrait' }, { value: 'landscape', label: 'Landscape' }]} /></Group>
          <Button className="ml-auto" busy={busy} disabled={!text.trim()} onClick={save}>Create PDF</Button>
        </div>
        {bad.length > 0 && <p className="text-[13px] text-warning">The built-in PDF fonts can’t draw {bad.slice(0, 4).join(' ')} — those characters will show as “?”.</p>}
        <ErrorNote error={error} />
        <Done show={!!done} title="Created — downloading" detail={done} onAgain={() => { setText(''); setDone(undefined); }} />
      </div>
      <PreviewPane url={preview} />
    </div>
  );
}

type PdfTextItem = { str: string; transform: number[]; width: number; height: number; dir: string; fontName: string; hasEOL: boolean };

function escapeCsvCell(value: string): string {
  const clean = value.replace(/\r?\n/g, ' ').trim();
  if (/[",\n\r]/.test(clean)) {
    return `"${clean.replace(/"/g, '""')}"`;
  }
  return clean;
}

async function extractCsvFromPdf(doc: PDFDocumentProxy): Promise<{ csv: string; rowCount: number; colCount: number }> {
  const allRows: { x: number; text: string }[][] = [];

  for (let pageNo = 1; pageNo <= doc.numPages; pageNo++) {
    const page = await doc.getPage(pageNo);
    const content = await page.getTextContent();
    const items = content.items.filter(
      (it): it is PdfTextItem => 'str' in it && typeof it.str === 'string' && it.str.trim().length > 0,
    );
    page.cleanup();

    const yGroups: { y: number; items: PdfTextItem[] }[] = [];
    for (const item of items) {
      const y = item.transform[5];
      const size = Math.max(6, Math.hypot(item.transform[0], item.transform[1]) || item.height || 10);
      const group = yGroups.find((g) => Math.abs(g.y - y) <= Math.max(2.5, size * 0.3));
      if (group) group.items.push(item);
      else yGroups.push({ y, items: [item] });
    }

    yGroups.sort((a, b) => b.y - a.y);

    for (const group of yGroups) {
      group.items.sort((a, b) => a.transform[4] - b.transform[4]);
      const cells: { x: number; text: string }[] = [];
      let curX = 0;
      let curText = '';
      let prevEndX: number | undefined;

      for (const item of group.items) {
        const x = item.transform[4];
        const size = Math.max(6, Math.hypot(item.transform[0], item.transform[1]) || item.height || 10);
        const w = item.width > 0 ? item.width : item.str.length * size * 0.5;
        if (prevEndX === undefined) {
          curX = x;
          curText = item.str;
        } else if (x - prevEndX > Math.max(8, size * 0.85)) {
          cells.push({ x: curX, text: curText.trim() });
          curX = x;
          curText = item.str;
        } else {
          if (x - prevEndX > size * 0.2 && !curText.endsWith(' ') && !item.str.startsWith(' ')) {
            curText += ' ';
          }
          curText += item.str;
        }
        prevEndX = x + w;
      }
      if (curText.trim()) cells.push({ x: curX, text: curText.trim() });
      if (cells.length > 0) allRows.push(cells);
    }
  }

  // Cluster column X positions across all rows
  const colCenters: number[] = [];
  for (const row of allRows) {
    for (const cell of row) {
      const matchIdx = colCenters.findIndex((cx) => Math.abs(cx - cell.x) <= 14);
      if (matchIdx === -1) colCenters.push(cell.x);
    }
  }
  colCenters.sort((a, b) => a - b);

  const colCount = Math.max(1, colCenters.length);
  const grid = allRows.map((row) => {
    const outRow = Array.from({ length: colCount }, () => '');
    for (const cell of row) {
      let bestIdx = 0;
      let bestDist = Infinity;
      colCenters.forEach((cx, idx) => {
        const dist = Math.abs(cx - cell.x);
        if (dist < bestDist) {
          bestDist = dist;
          bestIdx = idx;
        }
      });
      outRow[bestIdx] = outRow[bestIdx] ? `${outRow[bestIdx]} ${cell.text}` : cell.text;
    }
    return outRow.map(escapeCsvCell).join(',');
  });

  return { csv: grid.join('\n'), rowCount: allRows.length, colCount };
}

function PdfToCsv() {
  const { pdf, error, open, reset, setError } = useSinglePdf();
  const [csv, setCsv] = useState('');
  const [stats, setStats] = useState<{ rows: number; cols: number }>();
  const [copied, setCopied] = useState(false);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    setCsv('');
    setStats(undefined);
    if (!pdf) return;
    let alive = true;
    setBusy(true);
    void (async () => {
      try {
        const res = await extractCsvFromPdf(pdf.doc);
        if (alive) {
          setCsv(res.csv);
          setStats({ rows: res.rowCount, cols: res.colCount });
          setError(undefined);
        }
      } catch (e) {
        if (alive) setError((e as Error).message);
      } finally {
        if (alive) setBusy(false);
      }
    })();
    return () => { alive = false; };
  }, [pdf, setError]);

  if (!pdf) return <><Dropzone onFiles={([f]) => open(f)} /><ErrorNote error={error} /></>;

  const downloadCsv = () => {
    download(new Blob([csv], { type: 'text/csv;charset=utf-8' }), `${baseName(pdf.file.name)}.csv`, 'text/csv');
  };

  return (
    <div className="space-y-4">
      <FileChip file={pdf.file} extra={` · ${pdf.count} pages`} onRemove={reset} />

      <div className="flex flex-wrap items-center gap-3">
        <Button busy={busy} disabled={!csv.trim()} onClick={downloadCsv}>Download .csv</Button>
        <Button
          variant="secondary"
          disabled={!csv.trim() || busy}
          onClick={async () => {
            await navigator.clipboard.writeText(csv);
            setCopied(true);
            setTimeout(() => setCopied(false), 1500);
          }}
        >
          <Copy className="size-4" />
          {copied ? 'Copied' : 'Copy CSV'}
        </Button>
        {stats && (
          <span className="ml-auto text-[13px] text-faint">
            {stats.rows} rows · {stats.cols} columns
          </span>
        )}
      </div>

      <ErrorNote error={error} />

      {csv && (
        <textarea dir="auto"
          value={csv}
          onChange={(e) => setCsv(e.target.value)}
          spellCheck={false}
          aria-label="Extracted CSV"
          className="h-80 w-full resize-y rounded-2xl border border-line-strong bg-bg p-4 font-mono text-[12.5px] leading-relaxed outline-none focus:border-line-strong"
        />
      )}
    </div>
  );
}

export const Txt = () => <TextConvert kind="txt" />;
export const Md = () => <TextConvert kind="md" />;
export const Html = () => <TextConvert kind="html" />;

export function Csv() {
  const [dir, setDir] = useState<'csv-to-pdf' | 'pdf-to-csv'>('csv-to-pdf');
  return (
    <div className="space-y-6">
      <Group label="Direction">
        <Segmented
          id="csv-dir"
          value={dir}
          onChange={setDir}
          options={[
            { value: 'csv-to-pdf', label: 'CSV → PDF' },
            { value: 'pdf-to-csv', label: 'PDF → CSV' },
          ]}
        />
      </Group>

      {dir === 'csv-to-pdf' ? <TextConvert kind="csv" /> : <PdfToCsv />}
    </div>
  );
}

export const CsvToPdf = Csv;
