import { useEffect, useState } from 'react';
import { Button, Checkbox, Done, Dropzone, ErrorNote, FileChip, Group } from '../components/ui';
import { BeforeAfter, useFilterPages } from '../components/Filters';
import { LangPicker } from '../components/LangPicker';
import { ScanLamp } from '../components/ScanLamp';
import { Workspace } from '../components/Workspace';
import { language } from '../lib/lang';
import { loadOcrManifest, ocrBytes, ocrLanguages, tesseractCodes, type OcrManifest } from '../lib/ocrLangs';
import { baseName, download, formatBytes, openPdf, renderPage, toCanvas } from '../lib/pdf';
import { handoff, navigate } from '../lib/router';
import { rebuildPdf, type CleanPlan } from '../lib/rebuildPdf';
import type { PDFDocumentProxy } from 'pdfjs-dist';

const PREVIEW_DPI = 100;
const ACCEPT = 'application/pdf,.pdf,image/jpeg,image/png,image/webp';

export function CleanScan() {
  // a hand-off left over from an abandoned click must not open later
  useEffect(() => { handoff.file = undefined; }, []);
  const { files, pages, cur, setCur, before, error, setError, loading, open, reset } = useFilterPages(PREVIEW_DPI);
  const [manifest, setManifest] = useState<OcrManifest>();
  const [langs, setLangs] = useState<string[]>(['en']);
  const [out, setOut] = useState<{ doc: PDFDocumentProxy; plans: CleanPlan[]; file: File }>();
  const [rendered, setRendered] = useState<HTMLCanvasElement>();
  const [after, setAfter] = useState<string>();
  const [show, setShow] = useState(false);
  const [status, setStatus] = useState<string>();
  const [done, setDone] = useState<string>();
  useEffect(() => { void loadOcrManifest().then(setManifest).catch(() => setManifest({})); }, []);

  useEffect(() => {
    let alive = true;
    setRendered(undefined);
    if (out) void renderPage(out.doc, cur + 1, { scale: PREVIEW_DPI / 72 }).then((c) => { if (alive) setRendered(c); });
    return () => { alive = false; };
  }, [out, cur]);

  // the markers are painted on a copy of the preview only; the PDF never carries them
  useEffect(() => {
    if (!rendered) { setAfter(undefined); return; }
    const c = document.createElement('canvas'), x = c.getContext('2d')!, plan = out?.plans[cur];
    c.width = rendered.width; c.height = rendered.height;
    x.drawImage(rendered, 0, 0);
    if (show && plan) {
      x.strokeStyle = x.fillStyle = getComputedStyle(document.documentElement).getPropertyValue('--warning').trim();
      x.lineWidth = 1.5;
      const k = c.width / plan.w;
      for (const b of [...plan.patches, ...plan.figures]) {
        x.globalAlpha = 0.16; x.fillRect(b.x * k, b.y * k, b.w * k, b.h * k);
        x.globalAlpha = 1; x.strokeRect(b.x * k, b.y * k, b.w * k, b.h * k);
      }
    }
    setAfter(c.toDataURL('image/jpeg', 0.9));
  }, [rendered, show, out, cur]);

  const again = () => { reset(); setOut(undefined); setDone(undefined); };

  const run = async () => {
    setError(undefined); setDone(undefined); setOut(undefined); setStatus('Starting');
    try {
      // shortcut: edge detection runs only when every file is an image; mixed PDF + photo input is not flattened
      const { bytes, plans, stats } = await rebuildPdf(pages, tesseractCodes(langs), { photo: files.every((f) => f.type.startsWith('image/')), onStatus: setStatus });
      const name = `${baseName(files[0].name)}-clean.pdf`;
      download(bytes, name);
      setOut({ doc: await openPdf(bytes.slice()), plans, file: new File([bytes as BlobPart], name, { type: 'application/pdf' }) });
      setDone(`${stats.words} words typed · kept as pixels: ${stats.kept} · pictures: ${stats.figures} · ${formatBytes(bytes.length)} · ${name}`);
    } catch (e) { setError(`Couldn’t rebuild the scan: ${(e as Error).message}`); }
    finally { setStatus(undefined); }
  };

  if (!pages.length) return (
    <>
      <Dropzone onFiles={open} accept={ACCEPT} multiple label="Drop a scanned PDF or photos of pages" hint={loading ? 'Opening…' : 'PDF · JPG · PNG · WebP, stays on this device'} />
      <ErrorNote error={error} />
    </>
  );
  const offered = manifest ? ocrLanguages(manifest) : [];
  return (
    <div>
      <FileChip file={files[0]} extra={`${files.length > 1 ? ` · +${files.length - 1} more` : ''} · ${pages.length} page${pages.length > 1 ? 's' : ''}`} onRemove={status ? undefined : again} />
      <div className="mt-6">
        <Workspace
          main={status
            ? <ScanLamp src={before && toCanvas(before).toDataURL('image/jpeg', 0.85)} look="ink" status={status} />
            : <BeforeAfter before={before} after={after} cur={cur} count={pages.length} onPage={setCur} />}
          options={
            <div className="space-y-5">
              <Group label="Languages on the page">
                <div className="flex flex-wrap items-center gap-2">
                  {langs.map((c) => (
                    <Button key={c} size="sm" variant="ghost" disabled={!!status || langs.length === 1} onClick={() => setLangs(langs.filter((x) => x !== c))} ariaLabel={`Remove ${language(c)?.name}`}>{language(c)?.name} ×</Button>
                  ))}
                  <LangPicker label="Add an OCR language" value="" extra={[{ value: '', label: 'Add a language…' }]} filter={(l) => offered.includes(l) && !langs.includes(l.code)} onChange={(c) => c && setLangs([...langs, c])} />
                </div>
                {manifest && <p className="font-mono text-[11.5px] text-faint">Language data: {formatBytes(ocrBytes(manifest, langs))}, from this site</p>}
              </Group>
              {out && <Checkbox checked={show} onChange={setShow}>Show areas kept from the original</Checkbox>}
              {out && (
                <div className="space-y-2">
                  <Button variant="secondary" className="w-full" onClick={() => { handoff.file = out.file; navigate('/tools/edit-pdf'); }}>Edit text</Button>
                  <p className="text-[12.5px] leading-snug text-muted">Opens the result in Edit PDF. Words kept from the original are pictures: to change one, put a Cover over it and add Text.</p>
                </div>
              )}
              <p className="text-[12.5px] leading-snug text-muted">Latin text is retyped in a face like Arial or Times, other scripts in Noto Sans; italics are not detected. Words the reader is unsure of, handwriting, logos and stamps stay as original pixels. Paper tone, shadows and tilt are removed; curved pages are not flattened. A word read with confidence can still be wrong, so check names, amounts and numbers against the original. Words kept as pictures are not searchable.</p>
              <ErrorNote error={error} />
            </div>
          }
          action={<Button busy={!!status} onClick={run} disabled={!manifest} className="w-full">Rebuild</Button>}
        />
      </div>
      <Done show={!!done} title="Clean PDF ready" detail={done} onAgain={again} />
    </div>
  );
}
