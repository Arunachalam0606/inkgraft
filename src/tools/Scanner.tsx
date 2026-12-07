import { AnimatePresence, motion } from 'motion/react';
import { ZoomButton } from '../components/Zoom';
import { Camera, Crop, ImagePlus, RotateCw, ScanSearch, Trash2, X } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { PDFDocument } from '@cantoo/pdf-lib';
import { Button, Done, ErrorNote, Slider, Switch } from '../components/ui';
import { BeforeAfter, FilterPanel } from '../components/Filters';
import { download, formatBytes, pixels, toCanvas } from '../lib/pdf';
import { warp, type Pt } from '../lib/warp';
import { detectPage } from '../lib/edges';
import { shadowClean, shadowCleanDetailed } from '../lib/shadowClean';
import { hiddenItems, imgOf, MAX_HELD, paintHidden, pngOf, TOO_MANY_HELD } from '../lib/hiddenText';
import { HiddenTextReview, type ReviewPage } from '../components/HiddenTextReview';
import { ORIGINAL, applyFilter, isBinary, type FilterSet, type Img } from '../lib/filters';

interface Shot { id: number; img: HTMLCanvasElement; corners: Pt[]; found: boolean; filter: FilterSet; rotate: number; thumb: string }
let sid = 0;
const MAX = 2000; // longest side kept from a photo: enough for 150 DPI A4, light on memory

const fromSource = (src: CanvasImageSource, w: number, h: number) => {
  const k = Math.min(1, MAX / Math.max(w, h)), c = document.createElement('canvas');
  c.width = Math.round(w * k); c.height = Math.round(h * k);
  c.getContext('2d')!.drawImage(src, 0, 0, c.width, c.height);
  return c;
};
const AUTO: FilterSet = { ...ORIGINAL, id: 'auto' };
const fullFrame = (c: HTMLCanvasElement): Pt[] => [[0, 0], [c.width, 0], [c.width, c.height], [0, c.height]];

/** Straighten one shot into an A4-shaped image. */
const straighten = (s: Shot, W: number, H: number): Img => ({ data: warp(pixels(s.img), s.corners, W, H), width: W, height: H });

/** Filter and rotate a straightened shot. */
function finish(s: Shot, img: Img) {
  const flat = toCanvas(applyFilter(img, s.filter, img.width / 2480)), W = img.width, H = img.height;
  if (!(s.rotate % 360)) return flat;
  const side = s.rotate % 180 !== 0, out = document.createElement('canvas');
  out.width = side ? H : W; out.height = side ? W : H;
  const o = out.getContext('2d')!; o.translate(out.width / 2, out.height / 2); o.rotate((s.rotate * Math.PI) / 180); o.drawImage(flat, -W / 2, -H / 2);
  return out;
}

const SIDES = ['top', 'right', 'bottom', 'left'];

function CornerEditor({ shot, onChange }: { shot: Shot; onChange: (c: Pt[]) => void }) {
  const ref = useRef<HTMLDivElement>(null);
  const url = useRef(shot.img.toDataURL('image/jpeg', 0.8));
  /** Drag corner(s) `idx` by the pointer's movement: one index for a corner, two for an edge. */
  const drag = (idx: number[]) => (e: React.PointerEvent) => {
    e.preventDefault();
    const r = ref.current!.getBoundingClientRect(), kx = shot.img.width / r.width, ky = shot.img.height / r.height, start = shot.corners, x0 = e.clientX, y0 = e.clientY;
    const mv = (m: PointerEvent) => onChange(start.map((p, k) => (idx.includes(k) ? [Math.min(shot.img.width, Math.max(0, p[0] + (m.clientX - x0) * kx)), Math.min(shot.img.height, Math.max(0, p[1] + (m.clientY - y0) * ky))] : p)) as Pt[]);
    const up = () => { window.removeEventListener('pointermove', mv); window.removeEventListener('pointerup', up); };
    window.addEventListener('pointermove', mv); window.addEventListener('pointerup', up);
  };
  const pct = (p: Pt) => [(p[0] / shot.img.width) * 100, (p[1] / shot.img.height) * 100];
  const poly = shot.corners.map((p) => pct(p).join(',')).join(' ');
  return (
    <div ref={ref} className="relative touch-none overflow-hidden rounded-lg select-none">
      <img src={url.current} alt="Captured page" className="block w-full" draggable={false} />
      <svg viewBox="0 0 100 100" preserveAspectRatio="none" className="pointer-events-none absolute inset-0 size-full">
        <polygon points={poly} fill="var(--mint-wash)" stroke="#a1ffcb" strokeWidth="0.5" vectorEffect="non-scaling-stroke" />
      </svg>
      {shot.corners.map((p, i) => { const q = shot.corners[(i + 1) % 4], [x, y] = pct([(p[0] + q[0]) / 2, (p[1] + q[1]) / 2]); return (
        <button key={`e${i}`} onPointerDown={drag([i, (i + 1) % 4])} aria-label={`Edge ${SIDES[i]}`}
          className={`absolute -translate-x-1/2 -translate-y-1/2 cursor-grab rounded-full border-2 border-white bg-mint shadow-lg active:cursor-grabbing ${i % 2 ? 'h-9 w-4' : 'h-4 w-9'}`} style={{ left: `${x}%`, top: `${y}%` }} />
      ); })}
      {shot.corners.map((p, i) => { const [x, y] = pct(p); return (
        <button key={i} onPointerDown={drag([i])} aria-label={`Corner ${['top left', 'top right', 'bottom right', 'bottom left'][i]}`}
          className="absolute size-7 -translate-x-1/2 -translate-y-1/2 cursor-grab rounded-full border-2 border-white bg-accent shadow-lg active:cursor-grabbing" style={{ left: `${x}%`, top: `${y}%` }} />
      ); })}
    </div>
  );
}

export function Scanner() {
  const [shots, setShots] = useState<Shot[]>([]);
  const [cur, setCur] = useState<number>();
  const [cam, setCam] = useState<MediaStream>();
  const [preview, setPreview] = useState<string>();
  const [flat, setFlat] = useState<Img>();
  const [error, setError] = useState<string>();
  const [done, setDone] = useState<string>();
  const [busy, setBusy] = useState(false);
  const [clean, setClean] = useState(true);
  const [amount, setAmount] = useState(0.85);
  const [compare, setCompare] = useState(false);
  const [cleaned, setCleaned] = useState<Img>();
  const [review, setReview] = useState<{ pages: ReviewPage[]; resolve: (texts: string[][] | undefined) => void }>();
  const video = useRef<HTMLVideoElement>(null);
  const files = useRef<HTMLInputElement>(null);
  const shot = shots.find((s) => s.id === cur);

  useEffect(() => { if (video.current && cam) video.current.srcObject = cam; }, [cam]);
  useEffect(() => () => cam?.getTracks().forEach((t) => t.stop()), [cam]);
  useEffect(() => {
    if (!shot) { setPreview(undefined); setFlat(undefined); setCleaned(undefined); return; }
    const t = setTimeout(() => {
      const raw = straighten(shot, 620, 877), img = clean ? shadowClean(raw, { amount }) : raw;
      setFlat(raw); setCleaned(img); setPreview(finish(shot, img).toDataURL('image/jpeg', 0.85));
    }, 120);
    return () => clearTimeout(t);
  }, [shot, clean, amount]);

  const add = (c: HTMLCanvasElement) => {
    const { corners, found } = detectPage(pixels(c)), id = sid++;
    // a new page takes the filter of the previous one, so "same filter on every page" stays true
    setShots((x) => [...x, { id, img: c, corners, found, filter: x.at(-1)?.filter ?? AUTO, rotate: 0, thumb: c.toDataURL('image/jpeg', 0.5) }]); setCur(id);
  };
  const startCam = async () => {
    setError(undefined);
    try { setCam(await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment', width: { ideal: 1920 }, height: { ideal: 1080 } }, audio: false })); }
    catch { setError('Camera unavailable or permission denied — you can add photos instead.'); }
  };
  const capture = () => { const v = video.current!; add(fromSource(v, v.videoWidth, v.videoHeight)); };
  const addFiles = async (list: FileList | null) => { for (const f of Array.from(list ?? [])) { const b = await createImageBitmap(f); if (b.width * b.height > 40e6) { b.close(); setError(`${f.name} is too large (over 40 megapixels). Use a smaller photo.`); continue; } add(fromSource(b, b.width, b.height)); } };
  const upd = (patch: Partial<Shot>) => setShots((all) => all.map((s) => (s.id === cur ? { ...s, ...patch } : s)));

  const save = async () => {
    setBusy(true);
    try {
      const doc = await PDFDocument.create(), blobs: Blob[] = [], held: { i: number; png: Blob; items: ReturnType<typeof hiddenItems> }[] = [], forReview: ReviewPage[] = [];
      const encode = (s: Shot, img: Img) => { const c = finish(s, img); return new Promise<Blob>((r) => c.toBlob((b) => { c.width = c.height = 0; r(b!); }, 'image/jpeg', isBinary(s.filter) ? 0.75 : 0.82)); };
      for (const [i, s] of shots.entries()) {
        const raw = straighten(s, 1240, 1754);
        const { img, regions, shadow } = clean ? shadowCleanDetailed(raw, { amount }) : { img: raw, regions: [], shadow: undefined }, items = hiddenItems(regions);
        // a page whose finger covered text waits for the hidden-text step; the others are encoded now to keep memory low
        if (!items.length) { blobs[i] = await encode(s, img); continue; }
        if (held.length >= MAX_HELD) throw new Error(TOO_MANY_HELD);
        const png = await pngOf(img);
        held.push({ i, png, items }); forReview.push({ label: `Page ${i + 1} of ${shots.length}`, png, items, hands: regions.map((r) => r.box), shadow });
      }
      if (held.length) {
        const texts = await new Promise<string[][] | undefined>((resolve) => setReview({ pages: forReview, resolve }));
        setReview(undefined);
        if (!texts) return; // Back: nothing is saved and the options stay as they were
        for (const [k, h] of held.entries()) blobs[h.i] = await encode(shots[h.i], paintHidden(await imgOf(h.png), h.items.map((it, j) => ({ box: it.box, text: texts[k][j] }))));
      }
      for (const blob of blobs) {
        const img = await doc.embedJpg(new Uint8Array(await blob.arrayBuffer()));
        const [w, h] = img.width > img.height ? [841.89, 595.28] : [595.28, 841.89];
        doc.addPage([w, h]).drawImage(img, { x: 0, y: 0, width: w, height: h });
      }
      const out = await doc.save();
      download(out, 'scan.pdf'); setDone(`${shots.length} page${shots.length > 1 ? 's' : ''} · ${formatBytes(out.length)} · scan.pdf`);
    } catch (e) { setError((e as Error).message); } finally { setBusy(false); setReview(undefined); }
  };

  if (review) return <HiddenTextReview pages={review.pages} onDone={review.resolve} />;
  return (
    <div className="space-y-6">
      <div className="flex flex-wrap gap-2">
        {cam ? <Button onClick={() => { cam.getTracks().forEach((t) => t.stop()); setCam(undefined); }} variant="secondary"><X className="size-4" />Close camera</Button>
          : <Button onClick={startCam}><Camera className="size-4" />Use camera</Button>}
        <Button variant="secondary" onClick={() => files.current?.click()}><ImagePlus className="size-4" />Add photos</Button>
        <input ref={files} type="file" accept="image/*" multiple hidden onChange={(e) => { void addFiles(e.target.files); e.target.value = ''; }} />
        {shots.length > 0 && <Button className="ml-auto" busy={busy} onClick={save}>Save PDF · {shots.length} page{shots.length > 1 ? 's' : ''}</Button>}
      </div>
      <ErrorNote error={error} />
      <AnimatePresence>
        {cam && (
          <motion.div initial={{ opacity: 0, scale: 0.98 }} animate={{ opacity: 1, scale: 1 }} exit={{ opacity: 0 }} className="relative overflow-hidden rounded-2xl bg-black">
            <video ref={video} autoPlay playsInline muted className="block max-h-[60vh] w-full object-contain" />
            <button onClick={capture} aria-label="Capture page" className="absolute bottom-5 left-1/2 grid size-16 -translate-x-1/2 place-items-center rounded-full border-4 border-white/80 bg-white/20 backdrop-blur transition-transform active:scale-90"><span className="size-11 rounded-full bg-white" /></button>
          </motion.div>
        )}
      </AnimatePresence>
      {shots.length > 0 && (
        <div className="flex gap-3 overflow-x-auto pb-1 no-scrollbar">
          {shots.map((s, i) => (
            <button key={s.id} onClick={() => setCur(s.id)} className={`relative w-20 shrink-0 overflow-hidden rounded-lg border-2 ${s.id === cur ? 'border-accent' : 'border-transparent'}`} aria-label={`Page ${i + 1}`}>
              <img src={s.thumb} alt="" className="aspect-[3/4] w-full object-cover" /><span className="absolute bottom-0.5 left-1 text-[11px] font-semibold text-white drop-shadow">{i + 1}</span>
            </button>
          ))}
        </div>
      )}
      {shot && (
        <div className="grid gap-6 lg:grid-cols-2">
          <div>
            <div className="mb-2 flex flex-wrap items-center gap-2">
              <Button variant="ghost" onClick={() => upd(detectPage(pixels(shot.img)))}><ScanSearch className="size-4" />Auto-detect</Button>
              <Button variant="ghost" onClick={() => upd({ corners: fullFrame(shot.img), found: false })}><Crop className="size-4" />No crop</Button>
            </div>
            <p className="mb-2 text-[13px] text-muted" aria-live="polite">{shot.found ? 'Page edges found — drag a corner or an edge to adjust' : 'Using the whole photo — drag the corners or edges onto the paper, or try Auto-detect.'}</p>
            <CornerEditor key={shot.id} shot={shot} onChange={(corners) => upd({ corners })} />
          </div>
          <div className="space-y-4">
            <div className="flex flex-wrap items-end gap-3">
              <Button variant="secondary" onClick={() => upd({ rotate: shot.rotate + 90 })}><RotateCw className="size-4" />Rotate</Button>
              <Button variant="secondary" onClick={() => { setShots((all) => all.filter((x) => x.id !== shot.id)); setCur(shots.find((x) => x.id !== shot.id)?.id); }}><Trash2 className="size-4" />Remove</Button>
            </div>
            <div className="space-y-3 rounded-2xl border border-line bg-surface p-4">
              <Switch checked={clean} onChange={setClean}>Remove shadows and fingers</Switch>
              {clean && <Slider label="Amount" value={amount} min={0.1} max={1} step={0.05} format={(v) => String(Math.round(v * 100))} onChange={setAmount} />}
              {clean && <Switch checked={compare} onChange={setCompare}>Show before and after</Switch>}
              <p className="text-[12.5px] text-muted">Shadows are flattened and fingers at the page edge are painted out with the paper tone. Words under a hand are gone: when you save you can type them in, or retake the photo without the hand over it.</p>
            </div>
            {clean && compare && <BeforeAfter before={flat} after={preview} cur={0} count={1} onPage={() => undefined} />}
            <div className={`relative min-h-[300px] place-items-center rounded-2xl border border-line bg-surface-2 p-3 ${clean && compare ? 'hidden' : 'grid'}`}>
              {preview && <ZoomButton src={preview} label="Straightened page" />}
              {preview ? <img src={preview} alt="Straightened page" className="max-h-[70vh] rounded shadow-lg" /> : <span className="size-6 animate-pulse rounded-full bg-line-strong" />}
            </div>
            <FilterPanel page={cleaned} filters={shots.map((s) => s.filter)} cur={shots.indexOf(shot)} onChange={(fs) => setShots((all) => all.map((s, i) => ({ ...s, filter: fs[i] })))} />
          </div>
        </div>
      )}
      {!shots.length && !cam && <p className="text-[14px] text-muted">Photograph each page flat on a darker surface — the page edges are found automatically and you can fine-tune them. Everything — the camera feed included — stays on this device.</p>}
      <Done show={!!done} title="Scanned — downloading" detail={done} onAgain={() => { setShots([]); setCur(undefined); setDone(undefined); }} />
    </div>
  );
}
