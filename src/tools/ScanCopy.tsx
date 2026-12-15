import { Dices } from 'lucide-react';
import { useEffect, useState } from 'react';
import { PDFDocument } from '@cantoo/pdf-lib';
import { Button, Checkbox, Done, Dropzone, ErrorNote, Field, FileChip, Group, Segmented, Slider, inputCls } from '../components/ui';
import { ScanLamp } from '../components/ScanLamp';
import { BeforeAfter, FilterPanel, useFilterPages } from '../components/Filters';
import { applyFilter } from '../lib/filters';
import { PRESETS, scanLook, type PresetId, type ScanLook } from '../lib/scanLook';
import type { FoldKind } from '../lib/scanFold';
import type { StainKind } from '../lib/scanStains';
import { hash } from '../lib/scanFold';
import { md5 } from '../lib/md5';
import { parseRanges } from '../lib/ranges';
import { addImagePage, ocrWorker } from '../lib/raster';
import { addTextLayer, type OcrWord } from '../lib/ops';
import { baseName, download, formatBytes, pixels, toCanvas } from '../lib/pdf';

const PREVIEW_DPI = 100;
const ACCEPT = 'application/pdf,.pdf,image/jpeg,image/png,image/webp,.docx';
type Look = Omit<ScanLook, 'seed' | 'doc'>;
const EFFECTS: { key: { [K in keyof Look]: Look[K] extends number ? K : never }[keyof Look]; label: string; max?: number; unit?: string }[] = [
  { key: 'skew', label: 'Tilt', max: 1.5, unit: '°' },
  { key: 'paper', label: 'Paper tone' },
  { key: 'grain', label: 'Grain' },
  { key: 'blur', label: 'Optical blur' },
  { key: 'sharpen', label: 'Sharpening' },
  { key: 'light', label: 'Uneven light' },
  { key: 'dust', label: 'Dust & toner specks' },
  { key: 'lid', label: 'Lid shadow' },
  { key: 'ink', label: 'Ink density' },
  { key: 'book', label: 'Book scan' },
];
const STAINS: { value: StainKind; label: string }[] = [
  { value: 'coffee', label: 'Coffee rings' },
  { value: 'water', label: 'Water marks' },
  { value: 'foxing', label: 'Age spots' },
  { value: 'ink', label: 'Ink smudges' },
  { value: 'toner', label: 'Toner streaks & scratches' },
  { value: 'edges', label: 'Dirty edges' },
];
const FOLDS: { value: FoldKind; label: string }[] = [
  { value: 'none', label: 'None' },
  { value: 'half', label: 'Half' },
  { value: 'tri', label: 'Thirds' },
  { value: 'quarter', label: 'Quarter' },
  { value: 'eighths', label: 'Eighths' },
  { value: 'corner', label: 'Corner' },
];
const percent = (v: number) => String(Math.round(v * 100));
type PageList = ScanLook['foldPages'];

/** Which pages an effect goes on, as scanLook takes it. A typing mistake selects nothing and blocks the run. */
function usePageChoice(cur: number, count: number, active: boolean) {
  const [on, setOn] = useState<'all' | 'this' | 'some'>('all');
  const [range, setRange] = useState('');
  let pages: PageList = on === 'this' ? [cur + 1] : 'all', error: string | undefined;
  if (on === 'some' && count) {
    try { pages = parseRanges(range, count); } catch (e) { pages = []; if (active) error = (e as Error).message; }
  }
  return { on, setOn, range, setRange, pages, error };
}

function PageChoice({ id, what, choice }: { id: string; what: string; choice: ReturnType<typeof usePageChoice> }) {
  return (
    <>
      <Segmented id={id} label={`${what} on which pages`} size="sm" value={choice.on} onChange={choice.setOn} options={[{ value: 'all', label: 'All pages' }, { value: 'this', label: 'This page' }, { value: 'some', label: 'Pages' }]} />
      {choice.on === 'some' && (
        <Field label={`Pages with ${what.toLowerCase()}`}>
          <input value={choice.range} onChange={(e) => choice.setRange(e.target.value)} placeholder="1-3, 5" aria-invalid={!!choice.error} className={`${inputCls} font-mono`} />
          {choice.error && <span role="alert" className="text-[12.5px] text-danger">{choice.error}</span>}
        </Field>
      )}
    </>
  );
}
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

  // identifies the opened document, so another one never repeats its creases and marks
  const [doc, setDoc] = useState<number>();
  useEffect(() => {
    let alive = true;
    setDoc(undefined);
    // shortcut: hashes the first 4 MiB of each file plus its size; hash whole files if collisions show up
    void Promise.all(files.map(async (f) => `${md5(new Uint8Array(await f.slice(0, 4 << 20).arrayBuffer()))}:${f.size}`)).then((ids) => { if (alive) setDoc(hash(...ids)); });
    return () => { alive = false; };
  }, [files]);

  const folds = usePageChoice(cur, pages.length, look.fold !== 'none');
  const crumples = usePageChoice(cur, pages.length, look.crumple > 0);
  const stains = usePageChoice(cur, pages.length, look.stains.length > 0);
  const chosen = { foldPages: folds.pages, crumplePages: crumples.pages, stainOn: stains.pages };
  const rangeError = folds.error ?? crumples.error ?? stains.error, chosenKey = JSON.stringify(chosen);

  useEffect(() => {
    if (!before || !filter || doc === undefined) { setAfter(undefined); return; }
    const t = setTimeout(() => {
      const px = PREVIEW_DPI / 300, out = scanLook(applyFilter(before, filter, px), { ...look, ...chosen, doc, seed }, px, cur);
      setAfter(toCanvas(out).toDataURL(look.mode === 'bw' ? 'image/png' : 'image/jpeg', quality));
    }, 120);
    return () => clearTimeout(t);
    // chosenKey stands for the page lists, which are new arrays on every render
  }, [before, filter, look, doc, seed, cur, quality, chosenKey]);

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
        const img = scanLook(applyFilter(src, filters[i], px), { ...look, ...chosen, doc: doc!, seed }, px, i);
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
          {busy && status ? <ScanLamp after={after} look="scan" status={status} /> : <BeforeAfter before={before} after={after} cur={cur} count={pages.length} onPage={setCur} />}
          <section className="space-y-3 rounded-2xl border border-line bg-surface p-5">
            <h2 className="text-[14px] font-medium">Document filter</h2>
            <FilterPanel page={before} filters={filters} cur={cur} onChange={setFilters} />
          </section>
        </div>
        <div className="space-y-5 rounded-2xl border border-line bg-surface p-5">
          <Group label="Preset"><Segmented id="sc-preset" size="sm" value={preset} onChange={pickPreset} options={[{ value: 'office', label: 'Office' }, { value: 'copier', label: 'Photocopier' }, { value: 'phone', label: 'Phone app' }, { value: 'book', label: 'Old book' }, { value: 'custom', label: 'Custom' }]} /></Group>
          {preset !== 'custom' && <p className="-mt-3 text-[12px] text-faint">{PRESETS[preset].label}</p>}
          <div className="flex flex-wrap gap-4">
            <Group label="Colour"><Segmented id="sc-mode" value={look.mode} onChange={(mode) => tweak({ mode })} options={[{ value: 'color', label: 'Colour' }, { value: 'gray', label: 'Grayscale' }, { value: 'bw', label: 'B&W' }]} /></Group>
            <Group label="Resolution"><Segmented id="sc-dpi" value={dpi} onChange={setDpi} options={[{ value: 150, label: '150' }, { value: 200, label: '200' }, { value: 300, label: '300 DPI' }]} /></Group>
          </div>
          <div className="grid gap-x-5 gap-y-2 sm:grid-cols-2">
            {EFFECTS.map(({ key, label, max = 1, unit }) => (
              <Slider key={key} label={label} value={look[key]} min={0} max={max} step={max / 20} format={(v) => (unit ? `${v.toFixed(1)}${unit}` : percent(v))} onChange={(v) => tweak({ [key]: v })} />
            ))}
            <Slider label="JPEG quality" value={quality} min={0.4} max={0.95} step={0.05} format={percent} disabled={look.mode === 'bw'} onChange={(v) => { setQuality(v); setPreset('custom'); }} />
          </div>
          <Group label="Stains">
            <div className="grid gap-x-5 gap-y-1 sm:grid-cols-2">
              {STAINS.map(({ value, label }) => (
                <Checkbox key={value} checked={look.stains.includes(value)} onChange={(on) => tweak({ stains: on ? [...look.stains, value] : look.stains.filter((k) => k !== value) })}>{label}</Checkbox>
              ))}
            </div>
            <div className="grid gap-x-5 gap-y-2 sm:grid-cols-2">
              <Slider label="Stain strength" value={look.stainStrength} min={0} max={1} step={0.05} format={percent} disabled={!look.stains.length} onChange={(stainStrength) => tweak({ stainStrength })} />
              {stains.on === 'all' && <Slider label="Share of pages stained" value={look.stainPages} min={0} max={1} step={0.05} format={(v) => `${percent(v)}%`} disabled={!look.stains.length} onChange={(stainPages) => tweak({ stainPages })} />}
            </div>
            {look.stains.length > 0 && <PageChoice id="sc-stain-on" what="Stains" choice={stains} />}
          </Group>
          <Group label="Folds and crumple">
            <Segmented id="sc-fold" label="Fold" size="sm" value={look.fold} onChange={(fold) => tweak({ fold })} options={FOLDS} />
            {look.fold !== 'none' && (
              <>
                <div className="grid gap-x-5 gap-y-2 sm:grid-cols-2">
                  <Slider label="Depth" value={look.foldDepth} min={0} max={1} step={0.05} format={percent} onChange={(foldDepth) => tweak({ foldDepth })} />
                  <Slider label="Paper memory" value={look.foldMemory} min={0} max={1} step={0.05} format={percent} onChange={(foldMemory) => tweak({ foldMemory })} />
                </div>
                <PageChoice id="sc-fold-on" what="Folds" choice={folds} />
              </>
            )}
            <Slider label="Crumple" value={look.crumple} min={0} max={1} step={0.05} format={percent} onChange={(crumple) => tweak({ crumple })} />
            {look.crumple > 0 && <PageChoice id="sc-crumple-on" what="Crumple" choice={crumples} />}
          </Group>
          <div className="flex items-end gap-2">
            <div className="w-32"><Field label="Seed"><input type="number" min={0} value={seed} onChange={(e) => setSeed(Math.max(0, Math.floor(+e.target.value) || 0))} className={inputCls} /></Field></div>
            <Button variant="ghost" onClick={() => setSeed(Math.floor(Math.random() * 1e6))}><Dices className="size-4" />Shuffle</Button>
          </div>
          <p className="rounded-xl bg-surface-2 p-3 text-[12.5px] text-muted">The copy is image-only, like a real scan: its text can’t be selected or searched. Tick below to add an invisible text layer (OCR, English, slower).</p>
          <Checkbox checked={ocr} onChange={setOcr}>Keep searchable text</Checkbox>
          <Button busy={busy} disabled={!!rangeError || doc === undefined} onClick={run} className="w-full">Make scanned copy · {pages.length} page{pages.length > 1 ? 's' : ''}</Button>
          <ErrorNote error={error} />
        </div>
      </div>
      <Done show={!!done} title="Scanned copy — downloading" detail={done} onAgain={again} />
    </div>
  );
}
