import { useEffect, useState } from 'react';
import JSZip from 'jszip';
import { OpTool, type OpResult } from '../components/OpTool';
import { Field, Group, Segmented, inputCls } from '../components/ui';
import type { LoadedPdf } from '../components/pages';
import { baseName } from '../lib/pdf';
import { split } from '../lib/ops';
import { splitBySize } from '../lib/ops2';
import { groupsByText, pageTexts, readOutline, safeName, sectionsFromOutline, type OutlineEntry } from '../lib/ops4';

const label = (g: number[]) => (g.length === 1 ? `p${g[0] + 1}` : `p${g[0] + 1}-${g[g.length - 1] + 1}`);
const num = (i: number) => String(i + 1).padStart(2, '0');

/** Several named PDFs become one ZIP; a single one is downloaded as is. */
async function bundle(stem: string, files: { name: string; bytes: Uint8Array }[], detail: string): Promise<OpResult> {
  if (files.length === 1) return { data: files[0].bytes, name: files[0].name, detail };
  const zip = new JSZip();
  files.forEach((f) => zip.file(f.name, f.bytes));
  return { data: await zip.generateAsync({ type: 'blob' }), name: `${stem}-split.zip`, type: 'application/zip', detail };
}

export function SplitByText() {
  const [phrase, setPhrase] = useState('');
  const [matchCase, setMatchCase] = useState(false);
  return <OpTool action="Split at each match"
    note="A new file starts at every page that contains the phrase. Pages before the first match become their own file. Scanned pages without a text layer can’t be searched — run OCR first."
    options={() => (
      <>
        <Field label="Start a new file at pages containing"><input dir="auto" value={phrase} onChange={(e) => setPhrase(e.target.value)} placeholder="e.g. Invoice No." className={inputCls} /></Field>
        <Group label="Matching"><Segmented id="split-text-case" value={matchCase ? 'on' : 'off'} onChange={(v) => setMatchCase(v === 'on')} options={[{ value: 'off', label: 'Ignore case' }, { value: 'on', label: 'Match case' }]} /></Group>
      </>
    )}
    run={async (p) => {
      if (!phrase.trim()) throw new Error('Type the phrase to split at.');
      const groups = groupsByText(await pageTexts(p.doc), phrase, matchCase);
      if (groups.length < 2) throw new Error(`No page splits the file — “${phrase.trim()}” ${groups.length ? 'only appears on the first page' : 'was not found'}.`);
      const parts = await split(p.bytes, groups);
      const stem = baseName(p.file.name);
      return bundle(stem, parts.map((bytes, i) => ({ name: `${stem}-${num(i)}-${label(groups[i])}.pdf`, bytes })), `${parts.length} files`);
    }} />;
}

function OutlineOptions({ pdf, entries, onEntries, depth, onDepth }: { pdf: LoadedPdf; entries?: OutlineEntry[]; onEntries: (e?: OutlineEntry[]) => void; depth: number; onDepth: (d: number) => void }) {
  useEffect(() => { onEntries(undefined); void readOutline(pdf.doc).then(onEntries); }, [pdf]); // eslint-disable-line react-hooks/exhaustive-deps
  if (!entries) return <p className="text-[13px] text-muted">Reading bookmarks…</p>;
  if (!entries.length) return <p className="text-[14px] text-danger" role="alert">This PDF has no bookmarks (outline), so there is nothing to split by. Try Split by Text or Split PDF instead.</p>;
  const levels = Math.max(...entries.map((e) => e.depth));
  const count = sectionsFromOutline(entries, depth, pdf.count).length;
  return (
    <Group label={`Split at bookmarks up to level ${depth} · ${count} file${count > 1 ? 's' : ''}`}>
      <Segmented id="split-bm-depth" value={depth} onChange={onDepth} options={Array.from({ length: Math.min(levels, 5) }, (_, i) => ({ value: i + 1, label: i === 0 ? 'Top level' : `Level ${i + 1}` }))} />
    </Group>
  );
}

export function SplitByBookmarks() {
  const [entries, setEntries] = useState<OutlineEntry[]>();
  const [depth, setDepth] = useState(1);
  return <OpTool action="Split by bookmarks"
    note="Each section runs from its bookmark to the next one and is saved under the bookmark’s name. Pages before the first bookmark are left out."
    options={(pdf) => <OutlineOptions pdf={pdf} entries={entries} onEntries={setEntries} depth={depth} onDepth={setDepth} />}
    run={async (p) => {
      if (!entries?.length) throw new Error('This PDF has no bookmarks to split by.');
      const sections = sectionsFromOutline(entries, depth, p.count);
      const parts = await split(p.bytes, sections.map((s) => s.pages));
      const stem = baseName(p.file.name);
      return bundle(stem, parts.map((bytes, i) => ({ name: `${num(i)}-${safeName(sections[i].title)}.pdf`, bytes })), `${parts.length} sections`);
    }} />;
}

export function SplitBySize() {
  const [mb, setMb] = useState(5);
  return <OpTool action={`Split into parts under ${mb} MB`}
    note="Pages are added one by one and each part is measured as a real saved file. A single page larger than the limit gets its own file — compress first if you need it smaller."
    options={() => (
      <Field label="Limit per file (MB)">
        <input type="number" min={0.1} step={0.1} value={mb} onChange={(e) => setMb(+e.target.value)} className={`${inputCls} max-w-[140px]`} />
      </Field>
    )}
    run={async (p) => {
      if (!(mb > 0)) throw new Error('Enter a size limit above 0 MB.');
      const { parts, groups, oversized } = await splitBySize(p.bytes, mb * 1024 * 1024);
      const stem = baseName(p.file.name);
      const warn = oversized.length ? ` · warning: page${oversized.length > 1 ? 's' : ''} ${oversized.map((i) => i + 1).join(', ')} alone exceed${oversized.length > 1 ? '' : 's'} ${mb} MB` : '';
      return bundle(stem, parts.map((bytes, i) => ({ name: `${stem}-part${num(i)}-${label(groups[i])}.pdf`, bytes })), `${parts.length} part${parts.length > 1 ? 's' : ''}${parts.length === 1 ? ' (already under the limit)' : ''}${warn}`);
    }} />;
}
