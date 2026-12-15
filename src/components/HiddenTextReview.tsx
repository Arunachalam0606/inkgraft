import { useEffect, useMemo, useRef, useState } from 'react';
import { ArrowLeft, ArrowRight, Sparkles } from 'lucide-react';
import { Button, Field, inputCls, Switch } from './ui';
import { ScanLamp } from './ScanLamp';
import { toCanvas } from '../lib/pdf';
import { findEngine, suggest, type Engine } from '../lib/hiddenSuggest';
import { gapChars, imgOf, type HiddenItem } from '../lib/hiddenText';
import type { Box } from '../lib/shadowClean';
import type { Img } from '../lib/filters';

export interface ReviewPage {
  label: string;
  /** The cleaned page, without any typed text, as a lossless PNG (decoded only while it is on screen). */
  png: Blob;
  items: HiddenItem[];
  /** Every removed hand region (with or without text), for "Show changes". */
  hands: Box[];
  shadow?: Box;
}

const pct = (v: number, of: number) => `${(v / of) * 100}%`;
const place = (b: Box, img: Img) => ({ left: pct(b.x, img.width), top: pct(b.y, img.height), width: pct(b.w, img.width), height: pct(b.h, img.height) });

/**
 * The last step before saving: each gap a finger left in the text, with a crop of the cleaned page, a field for the
 * missing words and an optional on-device suggestion. The boxes are drawn over the preview only, never into the page.
 */
export function HiddenTextReview({ pages, onDone }: { pages: ReviewPage[]; onDone: (texts: string[][] | undefined) => void }) {
  const [at, setAt] = useState(0);
  const [texts, setTexts] = useState(() => pages.map((p) => p.items.map(() => '')));
  const [changes, setChanges] = useState(false);
  const [engine, setEngine] = useState<{ engine?: Engine; note: string }>();
  const [working, setWorking] = useState<{ key: string; step: string }>();
  const [notes, setNotes] = useState<Record<string, string>>({});
  /** Model suggestions waiting to be accepted: never put into a field by themselves. */
  const [offers, setOffers] = useState<Record<string, string>>({});
  const heading = useRef<HTMLHeadingElement>(null);
  const fields = useRef<Record<string, HTMLInputElement | null>>({});
  const page = pages[at];
  const [img, setImg] = useState<Img>();

  useEffect(() => { void findEngine().then(setEngine); }, []);
  useEffect(() => {
    let live = true;
    setImg(undefined);
    void imgOf(page.png).then((i) => { if (live) setImg(i); });
    return () => { live = false; };
  }, [page]);
  const ready = !!img;
  useEffect(() => { if (ready) heading.current?.focus(); }, [ready]); // a new step: tell a screen reader where it is
  const view = useMemo(() => {
    if (!img) return undefined;
    const c = toCanvas(img), url = c.toDataURL('image/jpeg', 0.85);
    // crop of each gap with some of the text around it
    const crops = page.items.map(({ box: b }) => {
      const x = Math.max(0, b.x - Math.max(60, b.w * 0.4)), y = Math.max(0, b.y - b.h * 1.3), w = Math.min(img.width, b.x + b.w + Math.max(60, b.w * 0.4)) - x, h = Math.min(img.height, b.y + b.h * 2.3) - y;
      const o = document.createElement('canvas'), k = Math.min(1, 480 / w);
      o.width = Math.max(1, Math.round(w * k)); o.height = Math.max(1, Math.round(h * k));
      o.getContext('2d')!.drawImage(c, x, y, w, h, 0, 0, o.width, o.height);
      const u = o.toDataURL('image/jpeg', 0.8);
      o.width = o.height = 0;
      return u;
    });
    c.width = c.height = 0;
    return { url, crops };
  }, [page, img]);

  const set = (i: number, v: string) => setTexts((all) => all.map((row, p) => (p === at ? row.map((t, k) => (k === i ? v : t)) : row)));
  const guess = async (i: number) => {
    const key = `${at}:${i}`;
    setNotes((n) => ({ ...n, [key]: '' })); setOffers(({ [key]: _, ...o }) => o);
    try {
      const s = await suggest(img!, page.items[i], engine!.engine!, (step) => setWorking({ key, step }));
      if (s) { setOffers((o) => ({ ...o, [key]: s })); setNotes((n) => ({ ...n, [key]: 'A guess from the sentence only, and it may be wrong. It is not added unless you use it.' })); } else setNotes((n) => ({ ...n, [key]: 'No likely words came to mind. Type them if you know them.' }));
    } catch (e) { setNotes((n) => ({ ...n, [key]: (e as Error).message })); }
    finally { setWorking(undefined); }
  };
  const total = pages.reduce((n, p) => n + p.items.length, 0), typed = texts.flat().filter((t) => t.trim()).length;

  if (!img || !view) return <ScanLamp status="Opening the page" />;
  return (
    <div className="space-y-5">
      <div>
        <h2 ref={heading} tabIndex={-1} className="text-[19px] font-medium tracking-tight outline-none">Text hidden by a finger</h2>
        <p className="mt-1.5 max-w-[62ch] text-[13.5px] text-muted">The finger was painted out, and {total === 1 ? 'one line' : `${total} lines`} of text under it went with it. If you know the words, type them and they are written into the page in the neighbouring text&rsquo;s size and colour. You can also skip this and leave the gaps blank.</p>
      </div>
      <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_minmax(0,440px)]">
        <div className="space-y-3">
          <div className="relative overflow-hidden rounded-2xl border border-line bg-surface-2 p-3">
            <div className="relative mx-auto w-fit max-w-full">
              <img src={view.url} alt={`${page.label}, cleaned`} className="block max-h-[72vh] max-w-full rounded shadow-lg" draggable={false} />
              {changes && page.shadow && <i aria-hidden className="pointer-events-none absolute rounded border-2 border-dashed border-muted" style={place(page.shadow, img)} />}
              {changes && page.hands.map((b, i) => <i key={`h${i}`} aria-hidden className="pointer-events-none absolute rounded border-2 border-dashed border-fg bg-fg/10" style={place(b, img)} />)}
              {page.items.map((it, i) => (
                <button key={it.id} type="button" aria-label={`Hidden text ${i + 1}: go to its field`} onClick={() => fields.current[`${at}:${i}`]?.focus()}
                  className="absolute rounded border-2 border-warning bg-warning/15 transition-colors duration-150 active:bg-warning/30 pointer-coarse:min-h-11 pointer-coarse:min-w-11" style={place(it.box, img)}>
                  <span className="absolute -top-2.5 -left-2.5 grid size-5 place-items-center rounded-full bg-warning font-mono text-[11px] font-medium text-bg">{i + 1}</span>
                </button>
              ))}
            </div>
          </div>
          <div className="flex flex-wrap items-center justify-between gap-3">
            <Switch checked={changes} onChange={setChanges}>Show changes</Switch>
            {pages.length > 1 && (
              <div className="flex items-center gap-2 font-mono text-[12.5px] text-muted">
                <Button size="sm" variant="secondary" disabled={at === 0} onClick={() => setAt(at - 1)} ariaLabel="Previous page"><ArrowLeft className="size-4" /></Button>
                {page.label}
                <Button size="sm" variant="secondary" disabled={at === pages.length - 1} onClick={() => setAt(at + 1)} ariaLabel="Next page"><ArrowRight className="size-4" /></Button>
              </div>
            )}
          </div>
          <p className="text-[12.5px] text-muted">{changes ? 'Dashed outlines show what was cleaned: hand regions filled with paper, and the area where a shadow was corrected. ' : ''}Numbered boxes mark the gaps. They are only drawn here, never saved.</p>
        </div>
        <div className="space-y-4">
          <p className="rounded-xl bg-surface-2 p-3 text-[12.5px] text-muted" aria-live="polite">{engine ? engine.note : 'Looking for an on-device model…'}</p>
          {page.items.map((it, i) => {
            const key = `${at}:${i}`, busy = working?.key === key;
            return (
              <div key={it.id} className="space-y-3 rounded-2xl border border-line bg-surface p-4">
                <div className="flex items-center gap-3">
                  <span className="grid size-6 shrink-0 place-items-center rounded-full bg-warning font-mono text-[12px] font-medium text-bg">{i + 1}</span>
                  <span className="text-[13px] text-muted">Hidden text {i + 1}</span>
                </div>
                {busy ? <ScanLamp status={working.step}><img src={view.crops[i]} alt="" className="block max-w-full" /></ScanLamp> : <img src={view.crops[i]} alt={`The page around hidden text ${i + 1}`} className="block max-w-full rounded-lg border border-line" />}
                <Field label="Missing words" hint={notes[key] || undefined}>
                  <input ref={(el) => { fields.current[key] = el; }} dir="auto" maxLength={Math.ceil(gapChars(it.box) * 2)} value={texts[at][i]} onChange={(e) => set(i, e.target.value)} placeholder="Type the words that were covered" className={inputCls} />
                </Field>
                {offers[key] && <Button size="sm" variant="ghost" onClick={() => { set(i, offers[key]); setOffers(({ [key]: _, ...o }) => o); fields.current[key]?.focus(); }}>Use <bdi dir="auto">&ldquo;{offers[key]}&rdquo;</bdi></Button>}
                <Button size="sm" variant="secondary" icon={<Sparkles />} disabled={!engine?.engine || !!working} onClick={() => void guess(i)}>Suggest</Button>
              </div>
            );
          })}
        </div>
      </div>
      <div className="flex flex-wrap gap-3">
        <Button onClick={() => onDone(texts)}>{typed ? `Add ${typed} line${typed > 1 ? 's' : ''} and save` : 'Save'}</Button>
        <Button variant="secondary" onClick={() => onDone(pages.map((p) => p.items.map(() => '')))}>Skip, leave blank</Button>
        <Button variant="ghost" onClick={() => onDone(undefined)}>Back, without saving</Button>
      </div>
    </div>
  );
}
