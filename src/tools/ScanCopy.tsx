import { Dices } from 'lucide-react';
import { useEffect, useState } from 'react';
import { PDFDocument } from '@cantoo/pdf-lib';
import { Button, Done, Dropzone, ErrorNote, FileChip, Group, Segmented } from '../components/ui';
import { BeforeAfter, FilterPanel, useFilterPages } from '../components/Filters';
import { applyFilter } from '../lib/filters';
import { PRESETS, scanLook, type PresetId, type ScanLook } from '../lib/scanLook';
import { addImagePage, ocrWorker } from '../lib/raster';
import { addTextLayer, type OcrWord } from '../lib/ops';
import { baseName, download, formatBytes, pixels, toCanvas } from '../lib/pdf';

const PREVIEW_DPI = 100;
const ACCEPT = 'application/pdf,.pdf,image/jpeg,image/png,image/webp,.docx';
type Look = Omit<ScanLook, 'seed'>;
const EFFECTS: { key: Exclude<keyof Look, 'mode'>; label: string; max?: number; unit?: string }[] = [
  { key: 'skew', label: 'Tilt', max: 1.5, unit: '°' },
  { key: 'paper', label: 'Paper tone' },
  { key: 'grain', label: 'Grain' },
  { key: 'blur', label: 'Optical blur' },
  { key: 'sharpen', label: 'Sharpening' },
  { key: 'light', label: 'Uneven light' },
  { key: 'dust', label: 'Dust & toner specks' },
  { key: 'lid', label: 'Lid shadow' },
  { key: 'ink', label: 'Ink density' },
];
interface TWord { text: string; confidence: number; bbox: { x0: number; y0: number; x1: number; y1: number } }

export function ScanCopy() {
  const { files, pages, filters, setFilters, cur, setCur, before, error, setError, loading, open, reset } = useFilterPages(PREVIEW_DPI);
  const [preset, setPreset] = useState<PresetId | 'custom'>('office');
  const [look, setLook] = useState<Look>(PRESETS.office.look);
  const [quality, setQuality] = useState(PRESETS.office.quality);
  const [seed, setSeed] = useState(1);
  const [dpi, setDpi] = useState(300);
  const [ocr, setOcr] = useState(false);
  const [after, setAfter] = useState<string>();
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState<string>();
  const [done, setDone] = useState<string>();
  const filter = filters[cur];

  useEffect(() => {
    if (!before || !filter) { setAfter(undefined); return; }
    const t = setTimeout(() => {
      const px = PREVIEW_DPI / 300, out = scanLook(applyFilter(before, filter, px), { ...look, seed: seed + cur }, px);
      setAfter(toCanvas(out).toDataURL(look.mode === 'bw' ? 'image/png' : 'image/jpeg', quality));
    }, 120);
    return () => clearTimeout(t);
  }, [before, filter, look, seed, cur, quality]);

  const pickPreset = (p: PresetId | 'custom') => { setPreset(p); if (p !== 'custom') { setLook(PRESETS[p].look); setQuality(PRESETS[p].quality); } };
  const tweak = (patch: Partial<Look>) => { setLook((l) => ({ ...l, ...patch })); setPreset('custom'); };

  const run = async () => {
    setBusy(true); setError(undefined);
    let worker: Awaited<ReturnType<typeof ocrWorker>> | undefined;
    try {
      if (ocr) { setStatus('Loading the text engine'); worker = await ocrWorker(); }
      const out = await PDFDocument.create(), text: { page: number; words: OcrWord[] }[] = [], px = dpi / 300;
      for (let i = 0; i < pages.length; i++) {
        setStatus(`Scanning page ${i + 1} of ${pages.length}`);
        await new Promise((r) => setTimeout(r)); // let the progress paint between heavy pages
        const p = pages[i], canvas = await p.render(dpi), src = pixels(canvas);
        canvas.width = canvas.height = 0;
        const img = scanLook(applyFilter(src, filters[i], px), { ...look, seed: seed + i }, px);
        await addImagePage(out, img, p.w, p.h, quality, look.mode === 'bw');
        if (worker) {
          setStatus(`Reading text on page ${i + 1} of ${pages.length}`);
          const c = toCanvas(img), { data } = await worker.recognize(c, {}, { blocks: true });
          c.width = c.height = 0;
          const words = ((data.blocks ?? []).flatMap((b) => b.paragraphs.flatMap((pa) => pa.lines.flatMap((l) => l.words))) as TWord[]).filter((w) => w.confidence > 35 && w.text.trim());
          const kx = p.w / img.width, ky = p.h / img.height;
          text.push({ page: i, words: words.map((w) => ({ text: w.text, x: w.bbox.x0 * kx, y: p.h - w.bbox.y1 * ky, w: (w.bbox.x1 - w.bbox.x0) * kx, h: (w.bbox.y1 - w.bbox.y0) * ky })) });
        }
      }
      let bytes = await out.save();
      if (text.length) bytes = (await addTextLayer(bytes, text)).bytes;
      const name = `${baseName(files[0].name)}-scanned.pdf`;
      download(bytes, name);
      setDone(`${pages.length} page${pages.length > 1 ? 's' : ''} · ${dpi} DPI · ${formatBytes(bytes.length)} · ${name}`);
    } catch (e) { setError(`Couldn’t make the scan: ${(e as Error).message}`); }
    finally { await worker?.terminate(); setBusy(false); setStatus(undefined); }
  };
  const again = () => { reset(); setDone(undefined); };

  if (!pages.length) return (
    <>
      <Dropzone onFiles={open} accept={ACCEPT} multiple label="Drop a PDF, Word file or images" hint={loading ? 'Opening…' : 'PDF · DOCX · JPG · PNG · WebP — stays on this device'} />
      <ErrorNote error={error} />
    </>
  );
  return (
    <div>
      <FileChip file={files[0]} extra={`${files.length > 1 ? ` · +${files.length - 1} more` : ''} · ${pages.length} page${pages.length > 1 ? 's' : ''}`} onRemove={again} />
      <div className="mt-6 grid gap-6 lg:grid-cols-[minmax(0,1fr)_minmax(0,460px)]">
        <div className="space-y-5">
          <BeforeAfter before={before} after={after} cur={cur} count={pages.length} onPage={setCur} />
          <section className="space-y-3 rounded-2xl border border-line bg-surface p-5">
            <h2 className="text-[14px] font-medium">Document filter</h2>
            <FilterPanel page={before} filters={filters} cur={cur} onChange={setFilters} />
          </section>
        </div>
        <div className="space-y-5 rounded-2xl border border-line bg-surface p-5">
          <Group label="Preset"><Segmented id="sc-preset" value={preset} onChange={pickPreset} options={[{ value: 'office', label: 'Office' }, { value: 'copier', label: 'Photocopier' }, { value: 'phone', label: 'Phone app' }, { value: 'custom', label: 'Custom' }]} /></Group>
          {preset !== 'custom' && <p className="-mt-3 text-[12px] text-faint">{PRESETS[preset].label}</p>}
          <div className="flex flex-wrap gap-4">
            <Group label="Colour"><Segmented id="sc-mode" value={look.mode} onChange={(mode) => tweak({ mode })} options={[{ value: 'color', label: 'Colour' }, { value: 'gray', label: 'Grayscale' }, { value: 'bw', label: 'B&W' }]} /></Group>
            <Group label="Resolution"><Segmented id="sc-dpi" value={dpi} onChange={setDpi} options={[{ value: 150, label: '150' }, { value: 200, label: '200' }, { value: 300, label: '300 DPI' }]} /></Group>
          </div>
          <div className="grid gap-x-5 gap-y-2 sm:grid-cols-2">
            {EFFECTS.map(({ key, label, max = 1, unit }) => (
              <label key={key} className="block text-[13px] text-muted">
                {label} · {unit ? `${look[key].toFixed(1)}${unit}` : Math.round(look[key] * 100)}
                <input type="range" min={0} max={max} step={max / 20} value={look[key]} onChange={(e) => tweak({ [key]: +e.target.value })} className="mt-1 w-full accent-[var(--accent)]" />
              </label>
            ))}
            <label className={`block text-[13px] text-muted ${look.mode === 'bw' ? 'opacity-40' : ''}`}>
              JPEG quality · {Math.round(quality * 100)}
              <input type="range" min={0.4} max={0.95} step={0.05} value={quality} disabled={look.mode === 'bw'} onChange={(e) => { setQuality(+e.target.value); setPreset('custom'); }} className="mt-1 w-full accent-[var(--accent)]" />
            </label>
          </div>
          <div className="flex items-end gap-2">
            <label className="block text-[13px] text-muted">Seed
              <input type="number" min={0} value={seed} onChange={(e) => setSeed(Math.max(0, Math.floor(+e.target.value) || 0))} className="mt-1 block w-28 rounded-xl border border-line-strong bg-bg px-3 py-2 text-[14px] text-fg outline-none focus:border-accent" />
            </label>
            <Button variant="ghost" onClick={() => setSeed(Math.floor(Math.random() * 1e6))}><Dices className="size-4" />Shuffle</Button>
          </div>
          <p className="rounded-xl bg-surface-2 p-3 text-[12.5px] text-muted">The copy is image-only, like a real scan: its text can’t be selected or searched. Tick below to add an invisible text layer (OCR, English, slower).</p>
          <label className="flex items-center gap-2 text-[13px]">
            <input type="checkbox" checked={ocr} onChange={(e) => setOcr(e.target.checked)} className="accent-[var(--accent)]" />Keep searchable text
          </label>
          <Button busy={busy} onClick={run} className="w-full">Make scanned copy · {pages.length} page{pages.length > 1 ? 's' : ''}</Button>
          {status && <p aria-live="polite" className="text-[12px] text-muted">{status}</p>}
          <ErrorNote error={error} />
        </div>
      </div>
      <Done show={!!done} title="Scanned copy — downloading" detail={done} onAgain={again} />
    </div>
  );
}
