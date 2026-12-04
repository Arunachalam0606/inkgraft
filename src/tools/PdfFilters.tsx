import { useEffect, useState } from 'react';
import { PDFDocument } from '@cantoo/pdf-lib';
import { Button, Done, Dropzone, ErrorNote, FileChip, Group, Segmented } from '../components/ui';
import { ScanLamp } from '../components/ScanLamp';
import { BeforeAfter, FilterPanel, useFilterPages } from '../components/Filters';
import { ORIGINAL, applyFilter, isBinary } from '../lib/filters';
import { addImagePage } from '../lib/raster';
import { baseName, download, formatBytes, pixels, toCanvas } from '../lib/pdf';

const PREVIEW_DPI = 100;
const QUALITY = 0.85;

export function PdfFilters() {
  const { files, pages, filters, setFilters, cur, setCur, before, error, setError, loading, open, reset } = useFilterPages(PREVIEW_DPI, { ...ORIGINAL, id: 'auto' });
  const [dpi, setDpi] = useState(200);
  const [after, setAfter] = useState<string>();
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState<string>();
  const [done, setDone] = useState<string>();
  const filter = filters[cur];

  useEffect(() => {
    if (!before || !filter) { setAfter(undefined); return; }
    const t = setTimeout(() => setAfter(toCanvas(applyFilter(before, filter, PREVIEW_DPI / 300)).toDataURL('image/jpeg', QUALITY)), 100);
    return () => clearTimeout(t);
  }, [before, filter]);

  const run = async () => {
    setBusy(true); setError(undefined);
    try {
      const out = await PDFDocument.create();
      for (let i = 0; i < pages.length; i++) {
        setStatus(`Filtering page ${i + 1} of ${pages.length}`);
        await new Promise((r) => setTimeout(r)); // let the progress paint between heavy pages
        const p = pages[i], canvas = await p.render(dpi), src = pixels(canvas);
        canvas.width = canvas.height = 0;
        await addImagePage(out, applyFilter(src, filters[i], dpi / 300), p.w, p.h, QUALITY, isBinary(filters[i]));
      }
      const bytes = await out.save(), name = `${baseName(files[0].name)}-filtered.pdf`;
      download(bytes, name);
      setDone(`${pages.length} page${pages.length > 1 ? 's' : ''} · ${dpi} DPI · ${formatBytes(bytes.length)} · ${name}`);
    } catch (e) { setError(`Couldn’t filter the pages: ${(e as Error).message}`); }
    finally { setBusy(false); setStatus(undefined); }
  };
  const again = () => { reset(); setDone(undefined); };

  if (!pages.length) return (
    <>
      <Dropzone onFiles={open} accept="application/pdf,.pdf,image/jpeg,image/png,image/webp" multiple label="Drop a PDF or images" hint={loading ? 'Opening…' : 'PDF · JPG · PNG · WebP — stays on this device'} />
      <ErrorNote error={error} />
    </>
  );
  return (
    <div>
      <FileChip file={files[0]} extra={`${files.length > 1 ? ` · +${files.length - 1} more` : ''} · ${pages.length} page${pages.length > 1 ? 's' : ''}`} onRemove={again} />
      <div className="mt-6 grid gap-6 lg:grid-cols-[minmax(0,1fr)_minmax(0,460px)]">
        {busy && status ? <ScanLamp after={after} status={status} /> : <BeforeAfter before={before} after={after} cur={cur} count={pages.length} onPage={setCur} />}
        <div className="space-y-5 rounded-2xl border border-line bg-surface p-5">
          <FilterPanel page={before} filters={filters} cur={cur} onChange={setFilters} />
          <Group label="Resolution"><Segmented id="pf-dpi" value={dpi} onChange={setDpi} options={[{ value: 150, label: '150' }, { value: 200, label: '200' }, { value: 300, label: '300 DPI' }]} /></Group>
          <p className="rounded-xl bg-surface-2 p-3 text-[12.5px] text-muted">Filtered pages are saved as images, so any selectable text becomes part of the picture. B&W and Eco pages are stored as compact 1-bit images.</p>
          <Button busy={busy} onClick={run} className="w-full">Save filtered PDF · {pages.length} page{pages.length > 1 ? 's' : ''}</Button>
          <ErrorNote error={error} />
        </div>
      </div>
      <Done show={!!done} title="Filtered — downloading" detail={done} onAgain={again} />
    </div>
  );
}
