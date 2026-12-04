import { useState, type ReactNode } from 'react';
import { ArrowDown } from 'lucide-react';
import { Button, Done, Dropzone, ErrorNote, FileChip, Thumb } from './ui';
import { PreviewPane, friendly, usePreview, useSinglePdf, type LoadedPdf } from './pages';
import { ScanLamp } from './ScanLamp';
import { Workspace } from './Workspace';
import { download, formatBytes } from '../lib/pdf';

export interface OpResult { data: Uint8Array | Blob; name: string; type?: string; detail?: string }

/** The first pages of the document, so a tool without a live preview still shows what it is working on. */
export function PageStrip({ pdf, max = 12 }: { pdf: LoadedPdf; max?: number }) {
  const n = Math.min(pdf.count, max);
  return (
    <div className="rounded-[20px] bg-surface p-4 sm:p-5">
      <p className="mb-3 font-mono text-[12px] text-muted">{pdf.count} page{pdf.count > 1 ? 's' : ''}{pdf.count > max ? ` · first ${max} shown` : ''}</p>
      <div className="grid grid-cols-[repeat(auto-fill,minmax(96px,1fr))] gap-3 sm:grid-cols-[repeat(auto-fill,minmax(120px,1fr))]">
        {Array.from({ length: n }, (_, i) => (
          <figure key={i}><Thumb doc={pdf.doc} page={i + 1} width={180} /><figcaption className="mt-1.5 text-center font-mono text-[11px] text-faint">{i + 1}</figcaption></figure>
        ))}
      </div>
    </div>
  );
}

/**
 * The common single-PDF tool: drop a file, set options, run, download.
 * `run` returns the file to save; `preview` (optional) renders page 1 of a PDF result live.
 */
export function OpTool({ options, run, action, preview, previewKey = '', note, after, working = 'Working' }: {
  options?: (pdf: LoadedPdf) => ReactNode;
  run: (pdf: LoadedPdf) => Promise<OpResult>;
  action: string;
  preview?: (bytes: Uint8Array) => Promise<Uint8Array>;
  previewKey?: string;
  note?: ReactNode;
  after?: (pdf: LoadedPdf) => ReactNode;
  /** status-line verb while running, e.g. "Compressing" */
  working?: string;
}) {
  const { pdf, error, open, reset, setError } = useSinglePdf();
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState<string>();
  const live = usePreview(preview ? pdf : undefined, preview ?? (async (b) => b), previewKey);

  const go = async () => {
    if (!pdf) return;
    setBusy(true); setError(undefined); setDone(undefined);
    try {
      const r = await run(pdf);
      download(r.data, r.name, r.type);
      const size = r.data instanceof Blob ? r.data.size : r.data.length;
      setDone(`${r.detail ? `${r.detail} · ` : ''}${formatBytes(size)} · ${r.name}`);
    } catch (e) { setError(friendly(e)); } finally { setBusy(false); }
  };
  const again = () => { reset(); setDone(undefined); };

  if (!pdf) return <><Dropzone onFiles={([f]) => open(f)} /><ErrorNote error={error} /></>;
  const main = (
    <div className="grid gap-4">
      <FileChip file={pdf.file} extra={` · ${pdf.count} pages`} onRemove={again} />
      {busy ? <ScanLamp doc={pdf.doc} status={`${working} · ${pdf.count} page${pdf.count > 1 ? 's' : ''}`} detail={pdf.file.name} />
        : preview ? <PreviewPane url={live.url} /> : <PageStrip pdf={pdf} />}
      <Done show={!!done} title="Done, downloading" detail={done} onAgain={again} />
      {after?.(pdf)}
    </div>
  );
  return (
    <Workspace main={main} options={options?.(pdf)} note={note}
      action={<div><Button busy={busy} onClick={go} icon={<ArrowDown />} className="w-full justify-between">{action}</Button><ErrorNote error={live.err || error} /></div>} />
  );
}
