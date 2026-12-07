import { useRef, useState, type UIEvent } from 'react';
import { Segmented } from './ui';
import { ZoomControls } from './Zoom';
import { CompareSlider, OrientationToggle } from './CompareSlider';
import type { Orientation } from '../lib/compareSlider';

type View = 'side' | 'slider' | 'overlay' | 'diff';

/** Visual comparison of one page. All panes share one zoom level and scroll together. */
export function CompareViews({ a, b, diff, page, names = ['Original', 'Changed'] }: { a?: string; b?: string; diff?: string; page: number; names?: [string, string] }) {
  const [first, second] = names;
  const [view, setView] = useState<View>('side');
  const [zoom, setZoom] = useState(1);
  const [mix, setMix] = useState(50);
  const [orientation, setOrientation] = useState<Orientation>('horizontal');
  const panes = useRef(new Set<HTMLDivElement>());
  const track = (el: HTMLDivElement | null) => { if (el) panes.current.add(el); };
  const sync = (e: UIEvent<HTMLDivElement>) => {
    const from = e.currentTarget;
    panes.current.forEach((p) => {
      if (!p.isConnected) { panes.current.delete(p); return; }
      if (p !== from && (p.scrollTop !== from.scrollTop || p.scrollLeft !== from.scrollLeft)) { p.scrollTop = from.scrollTop; p.scrollLeft = from.scrollLeft; }
    });
  };
  const img = (src: string | undefined, label: string) => (src
    ? <img src={src} alt={`${label}, page ${page}`} draggable={false} className="block w-full bg-white" />
    : <div className="grid aspect-[3/4] place-items-center text-[13px] text-faint">No page</div>);
  const pane = (title: string, body: React.ReactNode) => (
    <figure key={title} className="min-w-0">
      <figcaption className="mb-1.5 text-[12px] text-faint">{title}</figcaption>
      <div ref={track} onScroll={sync} className="max-h-[70dvh] overflow-auto rounded-lg bg-desk">
        <div style={{ width: `${zoom * 100}%` }}>{body}</div>
      </div>
    </figure>
  );
  const stacked = (top: React.CSSProperties) => (
    <div className="relative">
      {img(a, first)}
      {b && <img src={b} alt={`${second}, page ${page}`} draggable={false} style={top} className="absolute inset-x-0 top-0 block w-full bg-white" />}
    </div>
  );

  return (
    <div>
      <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
        <Segmented id="compare-view" size="sm" value={view} onChange={setView}
          options={[{ value: 'side', label: 'Side by side' }, { value: 'slider', label: 'Slider' }, { value: 'overlay', label: 'Overlay' }, ...(diff ? [{ value: 'diff' as const, label: 'Differences' }] : [])]} />
        <div className="flex flex-wrap items-center gap-3">
          {view === 'slider' && <OrientationToggle value={orientation} onChange={setOrientation} />}
          <ZoomControls zoom={zoom} onZoom={setZoom} />
        </div>
      </div>
      {view === 'overlay' && (
        <label className="mb-3 flex items-center gap-3 text-[12px] text-muted">
          {`${first} only`}
          <input type="range" min={0} max={100} value={mix} onChange={(e) => setMix(+e.target.value)} className="ig-range h-8 flex-1"
            style={{ '--v': `${mix}%` } as React.CSSProperties} aria-label={`${second} opacity`} />
          {`${second} only`}
        </label>
      )}
      <div className={view === 'side' ? 'grid grid-cols-2 gap-3' : 'mx-auto max-w-[760px]'}>
        {view === 'side' && [pane(first, img(a, first)), pane(second, img(b, second))]}
        {view === 'slider' && pane(`${first} ${orientation === 'horizontal' ? 'left of' : 'above'} the line, ${second.toLowerCase()} ${orientation === 'horizontal' ? 'right of' : 'below'} it`,
          <CompareSlider orientation={orientation} beforeLabel={first} afterLabel={second} before={img(a, first)}
            after={b ? <img src={b} alt={`${second}, page ${page}`} draggable={false} className="block w-full bg-white" /> : null} />)}
        {view === 'overlay' && pane(`${second} over ${first.toLowerCase()}`, stacked({ opacity: mix / 100 }))}
        {view === 'diff' && pane('Differences', img(diff, 'Differences'))}
      </div>
    </div>
  );
}
