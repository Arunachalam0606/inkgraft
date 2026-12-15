import { AnimatePresence, motion } from 'motion/react';
import { ArrowDown, Trash2, Undo2 } from 'lucide-react';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { toolById, type Tool } from '../lib/registry';
import { navigate } from '../lib/router';
import { historyMode, recent } from '../lib/prefs';
import { daysLeft, EXPIRY_COPY, KEPT_COPY, NEVER_COPY, runBytes, safeName, type FileMeta, type Run } from '../lib/history';
import { answerConsent, clearHistory, deleteRun, getBlob, historyAvailable, historyVersion, loadHistory, pendingConsent, setPreload } from '../lib/historyRuntime';
import { download, formatBytes } from '../lib/pdf';
import { Button, EASE_OUT, FileIcon, Select, Switch, fileKind, badgeOf, type FileKind } from '../components/ui';
import { ToolRow } from '../components/ToolRow';
import { openTool } from '../components/CommandPalette';

/** Tools that take a file of each kind, for "Open in another tool". */
const OPEN_IN: Partial<Record<FileKind, string[]>> = {
  PDF: ['merge', 'split', 'compress', 'organize', 'ocr', 'edit-pdf', 'pdf-to-word', 'extract-text', 'pdf-to-images', 'ai-chat'],
  IMG: ['images-to-pdf', 'pdf-filters'], DOC: ['word-to-pdf'], XLS: ['excel-to-pdf'], PPT: ['pptx-to-pdf'], TXT: ['txt-to-pdf'],
  MD: ['md-to-pdf'], HTML: ['html-to-pdf'], CSV: ['csv-to-pdf'], EPUB: ['ebook-to-pdf'], AUDIO: ['audio-to-pdf'],
};

const dayLabel = (ts: number) => {
  const d = new Date(ts), today = new Date();
  const diff = Math.round((new Date(today.toDateString()).getTime() - new Date(d.toDateString()).getTime()) / 864e5);
  return diff === 0 ? 'Today' : diff === 1 ? 'Yesterday' : d.toLocaleDateString(undefined, { weekday: 'long', day: 'numeric', month: 'long' });
};

async function filesOf(run: Run, side: 'in' | 'out') {
  const list = side === 'in' ? run.inputs : run.outputs;
  const files: File[] = [];
  for (const [i, f] of list.entries()) {
    const b = f.kept ? await getBlob(run.id, `${side}${i}`) : undefined;
    if (b) files.push(new File([b], safeName(f.name), { type: f.type }));
  }
  return files;
}

function Thumbs({ files }: { files: FileMeta[] }) {
  const urls = useMemo(() => files.map((f) => (f.thumb ? URL.createObjectURL(f.thumb) : undefined)), [files]);
  useEffect(() => () => urls.forEach((u) => u && URL.revokeObjectURL(u)), [urls]);
  return (
    <ul className="flex flex-wrap gap-3">
      {files.map((f, i) => {
        const kind = fileKind(f.name, f.type);
        return (
          <li key={i} className="flex w-[104px] flex-col items-center gap-1.5 text-center">
            <span className="grid h-[84px] w-full place-items-center overflow-hidden rounded-[10px] bg-surface-2 shadow-[inset_0_0_0_1px_var(--line)]">
              {urls[i] ? <img src={urls[i]} alt="" className="size-full object-cover object-top" /> : <FileIcon kind={kind} label={badgeOf(f.name, kind)} />}
            </span>
            <span dir="auto" className="w-full truncate text-[12px] text-muted" title={f.name}>{f.name}</span>
            {!f.kept && <span className="text-[11px] text-warning">Too large to keep</span>}
          </li>
        );
      })}
    </ul>
  );
}

function Entry({ run, onChange }: { run: Run; onChange: () => void }) {
  const tool = toolById(run.tool);
  const now = Date.now();
  const left = daysLeft(run, now);
  const lead = run.outputs.find((f) => f.kept) ?? run.inputs.find((f) => f.kept);
  const options = (lead ? OPEN_IN[fileKind(lead.name, lead.type)] ?? [] : []).map(toolById).filter((t): t is Tool => !!t?.ready && t.id !== run.tool);
  const go = async (toolId: string, side: 'in' | 'out') => {
    const t = toolById(toolId);
    const files = await filesOf(run, side);
    if (!t || !files.length) return;
    setPreload(t.id, side === 'out' ? files.slice(0, 1) : files);
    openTool(t);
  };
  const save = async (i: number) => {
    const f = run.outputs[i], b = await getBlob(run.id, `out${i}`);
    if (b) download(b, safeName(f.name), f.type || b.type);
  };
  return (
    <li className="rounded-[20px] bg-surface p-4 sm:p-5">
      <div className="flex items-start gap-3">
        <div className="min-w-0 flex-1">
          <button disabled={!tool} onClick={() => tool && openTool(tool)} className="text-left text-[16px] font-medium tracking-[-0.02em] hover:underline">{run.title}</button>
          <p className="mt-0.5 font-mono text-[12px] text-muted">
            {new Date(run.ts).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' })} · expires in {left} {left === 1 ? 'day' : 'days'}
          </p>
        </div>
        <button aria-label={`Delete ${run.title} from history`} onClick={async () => { await deleteRun(run.id); onChange(); }}
          className="grid size-10 shrink-0 place-items-center rounded-full text-muted transition-colors hover:bg-surface-2 hover:text-fg active:bg-surface-2 pointer-coarse:size-11"><Trash2 className="size-4" /></button>
      </div>
      {run.inputs.length > 0 && <div className="mt-4"><p className="mb-2 font-mono text-[11px] tracking-wide text-faint uppercase">Opened</p><Thumbs files={run.inputs} /></div>}
      <div className="mt-4">
        <p className="mb-1 font-mono text-[11px] tracking-wide text-faint uppercase">Results</p>
        <ul className="divide-y divide-line">
          {run.outputs.map((f, i) => (
            <li key={i} className="flex min-h-12 items-center gap-3 py-1.5">
              <span className="min-w-0 flex-1"><span dir="auto" className="block truncate text-[14.5px]" title={f.name}>{f.name}</span><span className="font-mono text-[12px] text-muted">{formatBytes(f.size)}{!f.kept && ' · too large to keep'}</span></span>
              <Button size="sm" variant="secondary" disabled={!f.kept} onClick={() => save(i)} icon={<ArrowDown />} ariaLabel={`Download ${f.name}`}>Download</Button>
            </li>
          ))}
        </ul>
      </div>
      <div className="mt-4 flex flex-wrap items-center gap-2">
        {tool && run.inputs.some((f) => f.kept) && <Button size="sm" variant="secondary" icon={<Undo2 />} onClick={() => go(run.tool, 'in')}>Use again</Button>}
        {options.length > 0 && <Select size="sm" className="w-[220px]" value={undefined} placeholder="Open in another tool…" label="Open in another tool"
          options={options.map((t) => ({ value: t.id, label: t.name }))} onChange={(id) => go(id, run.outputs.some((f) => f.kept) ? 'out' : 'in')} />}
      </div>
    </li>
  );
}

export default function HistoryPage() {
  const mode = historyMode.use();
  const available = historyAvailable.use();
  const version = historyVersion.use();
  const recents = recent.use();
  const [runs, setRuns] = useState<Run[]>();
  const load = useCallback(() => { void loadHistory().then(setRuns); }, []);
  useEffect(load, [load, version]);

  const days = useMemo(() => {
    const g: { label: string; runs: Run[] }[] = [];
    for (const r of runs ?? []) { const label = dayLabel(r.ts); (g.at(-1)?.label === label ? g.at(-1)! : g[g.push({ label, runs: [] }) - 1]).runs.push(r); }
    return g;
  }, [runs]);
  const tools = recents.map(toolById).filter(Boolean) as Tool[];

  return (
    <section className="px-6 pt-16 pb-24 sm:px-10">
      <h1 data-large-title className="text-[clamp(1.8rem,3vw,2.4rem)] font-medium tracking-[-0.04em]">History</h1>
      <p className="mt-2 max-w-[60ch] text-muted">Deleted 7 days after use, the next time inkgraft is opened in this browser at the latest. Clear it now in{' '}
        <button onClick={() => navigate('/settings')} className="underline decoration-line-strong underline-offset-4 hover:text-fg">Settings</button>.</p>
      {!available && <p role="status" className="mt-4 max-w-[60ch] rounded-[14px] bg-surface p-4 text-[14px] text-muted">This browser window does not allow storage (private browsing, for example), so history is off here.</p>}
      {available && mode !== 'on' && <p className="mt-4 max-w-[60ch] rounded-[14px] bg-surface p-4 text-[14px] text-muted">History is {mode === 'off' ? 'off' : 'not on yet'}. Turn it on in <button onClick={() => navigate('/settings')} className="underline underline-offset-4 hover:text-fg">Settings</button> to keep files and results here.</p>}
      {runs && runs.length === 0 && available && (
        <p className="mt-8 max-w-[56ch] text-muted">Nothing here yet. {KEPT_COPY} {NEVER_COPY}</p>
      )}
      <div className="mt-8 grid gap-8">
        {days.map((d) => (
          <div key={d.label}>
            <h2 className="mb-3 font-mono text-[12px] tracking-wide text-faint uppercase">{d.label}</h2>
            <ul className="grid gap-3 lg:grid-cols-2">{d.runs.map((r) => <Entry key={r.id} run={r} onChange={load} />)}</ul>
          </div>
        ))}
      </div>
      {tools.length > 0 && (
        <>
          <h2 className="mt-14 mb-3 font-mono text-[12px] tracking-wide text-faint uppercase">Recent tools</h2>
          <div className="grid gap-1 md:grid-cols-2 xl:grid-cols-3">{tools.map((t) => <ToolRow key={t.id} tool={t} />)}</div>
        </>
      )}
    </section>
  );
}

export function SettingsPage() {
  const mode = historyMode.use();
  const available = historyAvailable.use();
  const version = historyVersion.use();
  const [runs, setRuns] = useState<Run[]>();
  const [sure, setSure] = useState(false);
  const [offAsk, setOffAsk] = useState(false);
  useEffect(() => { void loadHistory().then(setRuns); }, [version]);
  const used = runs?.reduce((n, r) => n + runBytes(r), 0);
  return (
    <section className="px-6 pt-16 pb-24 sm:px-10">
      <h1 data-large-title className="text-[clamp(1.8rem,3vw,2.4rem)] font-medium tracking-[-0.04em]">Settings</h1>
      <div className="mt-8 max-w-[640px] rounded-[20px] bg-surface p-5 sm:p-6">
        <h2 className="text-[17px] font-medium tracking-[-0.02em]">History</h2>
        <p className="mt-1 text-[14.5px] text-muted">{KEPT_COPY} {EXPIRY_COPY} {NEVER_COPY} Your browser may clear this storage on its own.</p>
        <Switch className="mt-4" checked={mode === 'on' && available} disabled={!available} onChange={(v) => { historyMode.set(v ? 'on' : 'off'); setOffAsk(!v && !!runs?.length); }}>Keep a history on this device</Switch>
        {!available && <p className="mt-2 text-[13.5px] text-muted">Storage is not available in this window, so history stays off.</p>}
        {offAsk && (
          <div className="mt-3 flex flex-wrap items-center gap-2">
            <span className="text-[14px]">Delete saved files now?</span>
            <Button size="sm" onClick={async () => { await clearHistory(); setOffAsk(false); }}>Delete</Button>
            <Button size="sm" variant="ghost" onClick={() => setOffAsk(false)}>Keep them until they expire</Button>
          </div>
        )}
        <p className="mt-4 font-mono text-[12px] text-muted">Storage used: {used === undefined ? '…' : formatBytes(used)}</p>
        <div className="mt-4 flex flex-wrap items-center gap-2">
          {!sure ? <Button size="sm" variant="secondary" onClick={() => setSure(true)} disabled={!runs?.length}>Clear history now</Button> : (
            <>
              <span className="text-[14px]">Delete every saved file now?</span>
              <Button size="sm" onClick={async () => { await clearHistory(); setSure(false); }}>Delete all</Button>
              <Button size="sm" variant="ghost" onClick={() => setSure(false)}>Cancel</Button>
            </>
          )}
        </div>
      </div>
    </section>
  );
}

/** The one-time question, shown when the first run finishes and nothing has been chosen yet. */
export function HistoryConsent() {
  const pending = pendingConsent.use();
  const [more, setMore] = useState(false);
  const names = pending ? [...pending.inputs.map((f) => f.name), ...pending.outputs.map((o) => o.name)] : [];
  return (
    <AnimatePresence>
      {pending && (
        <motion.div role="dialog" aria-label="Keep a history on this device" initial={{ opacity: 0, y: 12 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: 8 }} transition={{ duration: 0.25, ease: EASE_OUT }}
          className="fixed right-4 bottom-[calc(76px+var(--safe-b))] left-4 z-40 rounded-[20px] border border-line-strong bg-raised p-5 shadow-[var(--soft)] md:right-6 md:bottom-6 md:left-auto md:w-[400px]">
          <h2 className="text-[17px] font-medium tracking-[-0.02em]">Keep a history on this device?</h2>
          <p className="mt-1.5 text-[14px] text-muted">
            Your files and results stay in this browser for 7 days, never uploaded. Anyone using this browser can open them.{' '}
            <button type="button" aria-expanded={more} onClick={() => setMore((m) => !m)} className="relative text-ink underline underline-offset-2 before:absolute before:-inset-x-2 before:-inset-y-3 before:content-[''] active:opacity-70">{more ? 'Show less' : 'Learn more'}</button>
          </p>
          {more && <p className="mt-2 text-[13px] text-muted">{KEPT_COPY} {EXPIRY_COPY} {NEVER_COPY} Turn it off, or clear it now, in Settings.</p>}
          <p className="mt-3 font-mono text-[11px] tracking-wide text-faint uppercase">This would keep</p>
          <ul className="mt-1 text-[13.5px]">
            {names.slice(0, 3).map((n, i) => <li key={i} dir="auto" className="truncate">{safeName(n)}</li>)}
            {names.length > 3 && <li className="text-muted">and {names.length - 3} more</li>}
          </ul>
          <div className="mt-4 flex flex-wrap gap-2">
            <Button size="sm" onClick={() => answerConsent('on')}>Keep history</Button>
            <Button size="sm" variant="secondary" onClick={() => answerConsent('off')}>Don't keep</Button>
          </div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
