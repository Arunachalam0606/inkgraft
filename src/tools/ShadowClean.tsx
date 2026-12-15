import { useEffect, useState } from 'react';
import JSZip from 'jszip';
import { PDFDocument } from '@cantoo/pdf-lib';
import { Button, Done, Dropzone, ErrorNote, FileChip, Group, Segmented, Slider, Switch } from '../components/ui';
import { ScanLamp } from '../components/ScanLamp';
import { BeforeAfter, useFilterPages } from '../components/Filters';
import { ORIGINAL, type Img } from '../lib/filters';
import { shadowClean, shadowCleanDetailed } from '../lib/shadowClean';
import { hiddenItems, imgOf, MAX_HELD, paintHidden, pngOf, TOO_MANY_HELD } from '../lib/hiddenText';
import { HiddenTextReview, type ReviewPage } from '../components/HiddenTextReview';
import { safe } from '../lib/exportFormats';
import { baseName, download, formatBytes, pixels, toCanvas } from '../lib/pdf';

const PREVIEW_DPI = 100;
const QUALITY = 0.88;
const MAX_SIDE = 4000; // px; a 300 DPI render of a large page would otherwise exhaust memory

export function ShadowClean() {
  const { files, pages, cur, setCur, before, error, setError, loading, open, reset } = useFilterPages(PREVIEW_DPI, ORIGINAL);
  const [amount, setAmount] = useState(0.85);
  const [shadows, setShadows] = useState(true);
  const [hands, setHands] = useState(true);
  const [dpi, setDpi] = useState(200);
  const [as, setAs] = useState<'pdf' | 'jpg' | 'png'>('pdf');
  const [after, setAfter] = useState<string>();
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState<string>();
  const [done, setDone] = useState<string>();
  const [review, setReview] = useState<{ pages: ReviewPage[]; resolve: (texts: string[][] | undefined) => void }>();

  useEffect(() => {
    if (!before) { setAfter(undefined); return; }
    const t = setTimeout(() => setAfter(toCanvas(shadowClean(before, { amount, shadows, hands })).toDataURL('image/jpeg', QUALITY)), 100);
    return () => clearTimeout(t);
  }, [before, amount, shadows, hands]);

  const run = async () => {
    setBusy(true); setError(undefined);
    try {
      const out = await PDFDocument.create(), zip = new JSZip(), stem = `${safe(baseName(files[0].name))}-clean`, mime = as === 'png' ? 'image/png' : 'image/jpeg';
      // clean every page and keep it as a picture; a page whose finger covered text is held back for the hidden-text step at the end
      const shots: Blob[] = [], held: { i: number; png: Blob; items: ReturnType<typeof hiddenItems> }[] = [], forReview: ReviewPage[] = [];
      const encode = (img: Img) => { const c = toCanvas(img); return new Promise<Blob>((r) => c.toBlob((b) => { c.width = c.height = 0; r(b!); }, mime, QUALITY)); };
      for (let i = 0; i < pages.length; i++) {
        setStatus(`Cleaning page ${i + 1} of ${pages.length}`);
        await new Promise((r) => setTimeout(r)); // let the progress paint between heavy pages
        const p = pages[i], canvas = await p.render(Math.min(dpi, (MAX_SIDE * 72) / Math.max(p.w, p.h))), { img, regions, shadow } = shadowCleanDetailed(pixels(canvas), { amount, shadows, hands });
        canvas.width = canvas.height = 0;
        const items = hiddenItems(regions);
        if (!items.length) { shots[i] = await encode(img); continue; }
        if (held.length >= MAX_HELD) throw new Error(TOO_MANY_HELD);
        const png = await pngOf(img);
        held.push({ i, png, items }); forReview.push({ label: `Page ${i + 1} of ${pages.length}`, png, items, hands: regions.map((r) => r.box), shadow });
      }
      if (held.length) {
        setStatus(undefined);
        const texts = await new Promise<string[][] | undefined>((resolve) => setReview({ pages: forReview, resolve }));
        setReview(undefined);
        if (!texts) return; // Back: nothing is saved and the options stay as they were
        for (const [k, h] of held.entries()) shots[h.i] = await encode(paintHidden(await imgOf(h.png), h.items.map((it, j) => ({ box: it.box, text: texts[k][j] }))));
      }
      if (as === 'pdf') for (const [i, blob] of shots.entries()) out.addPage([pages[i].w, pages[i].h]).drawImage(await out.embedJpg(new Uint8Array(await blob.arrayBuffer())), { x: 0, y: 0, width: pages[i].w, height: pages[i].h });
      else for (const [i, blob] of shots.entries()) zip.file(`${stem}-p${String(i + 1).padStart(3, '0')}.${as}`, blob);
      const n = `${pages.length} page${pages.length > 1 ? 's' : ''}`;
      if (as === 'pdf') { const bytes = await out.save(); download(bytes, `${stem}.pdf`); setDone(`${n} · ${dpi} DPI · ${formatBytes(bytes.length)} · ${stem}.pdf`); return; }
      const single = pages.length === 1, blob = single ? (await zip.file(/./)[0].async('blob')) : await zip.generateAsync({ type: 'blob' });
      download(blob, single ? `${stem}-p001.${as}` : `${stem}-${as}.zip`, single ? mime : 'application/zip');
      setDone(`${n} · ${dpi} DPI · ${formatBytes(blob.size)}${single ? '' : ' ZIP'}`);
    } catch (e) { setError(`Couldn’t clean the pages: ${(e as Error).message}`); }
    finally { setBusy(false); setStatus(undefined); setReview(undefined); }
  };
  const again = () => { reset(); setDone(undefined); };

  if (review) return <HiddenTextReview pages={review.pages} onDone={review.resolve} />;
  if (!pages.length) return (
    <>
      <Dropzone onFiles={open} accept="application/pdf,.pdf,image/jpeg,image/png,image/webp" multiple label="Drop photos or PDFs" hint={loading ? 'Opening…' : 'PDF · JPG · PNG · WebP, several files at once — stays on this device'} />
      <ErrorNote error={error} />
    </>
  );
  return (
    <div>
      <FileChip file={files[0]} extra={`${files.length > 1 ? ` · +${files.length - 1} more` : ''} · ${pages.length} page${pages.length > 1 ? 's' : ''}`} onRemove={again} />
      <div className="mt-6 grid gap-6 lg:grid-cols-[minmax(0,1fr)_minmax(0,420px)]">
        {busy && status ? <ScanLamp after={after} status={status} /> : <BeforeAfter before={before} after={after} cur={cur} count={pages.length} onPage={setCur} />}
        <div className="space-y-5 rounded-2xl border border-line bg-surface p-5">
          <Switch checked={shadows} onChange={setShadows}>Remove shadows and uneven light</Switch>
          <Switch checked={hands} onChange={setHands}>Remove fingers and hands at the page edge</Switch>
          <Slider label="Amount" value={amount} min={0.1} max={1} step={0.05} format={(v) => String(Math.round(v * 100))} onChange={setAmount} />
          <Group label="Save as"><Segmented id="sc-as" value={as} onChange={setAs} options={[{ value: 'pdf', label: 'PDF' }, { value: 'jpg', label: 'JPG' }, { value: 'png', label: 'PNG' }]} /></Group>
          <Group label="Resolution"><Segmented id="sc-dpi" value={dpi} onChange={setDpi} options={[{ value: 150, label: '150' }, { value: 200, label: '200' }, { value: 300, label: '300 DPI' }]} /></Group>
          <p className="rounded-xl bg-surface-2 p-3 text-[12.5px] text-muted">Works best on a photo already cropped to the page. Fingers are painted out with the paper tone, so words under a hand are gone: before saving you can type them in, or better, retake the photo without the hand over it. Pages are saved as images.</p>
          <Button busy={busy} onClick={run} className="w-full" disabled={!shadows && !hands}>Save cleaned pages · {pages.length}</Button>
          <ErrorNote error={error} />
        </div>
      </div>
      <Done show={!!done} title="Cleaned — downloading" detail={done} onAgain={again} />
    </div>
  );
}
