import { ArrowDown, Maximize2, Minimize2, X } from 'lucide-react';
import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { Button } from '../ui';
import { Sheet, useCompact, type Detent } from '../Sheet';

export interface EditorTab { id: string; name: string }

/**
 * The editor frame: a top bar with the open files as tabs and the Export pill, a page rail on the left, the
 * canvas in the middle and an inspector on the right. Below 768px the rail is hidden and the inspector becomes
 * the phone layout is normal page flow (status and export, tools, `rail`, canvas, `below`) with the inspector in a
 * bottom Sheet that is only there when the caller opens it. Everything is passed in, so the editing logic stays
 * with the caller.
 */
export function EditorShell({ tabs, activeTab, onTab, onCloseTab, onExport, exportLabel = 'Export PDF', exportBusy, exportDisabled, status, rail, canvas, toolbar, inspector, inspectorTitle = 'Properties', detent: controlled, onDetent, below, sheetHeader }: {
  tabs: EditorTab[]; activeTab: string; onTab: (id: string) => void; onCloseTab?: (id: string) => void;
  onExport: () => void; exportLabel?: string; exportBusy?: boolean; exportDisabled?: boolean;
  /** Mono note on the right of the top bar, e.g. "Edited · not uploaded". */
  status?: ReactNode;
  rail?: ReactNode; canvas: ReactNode; toolbar?: ReactNode; inspector?: ReactNode; inspectorTitle?: string;
  /** Controlled sheet position on phones; without it the shell keeps its own. */
  detent?: Detent; onDetent?: (d: Detent) => void;
  /** Phones only: content under the canvas, and controls in the sheet's header. */
  below?: ReactNode; sheetHeader?: ReactNode;
}) {
  const compact = useCompact();
  const [own, setOwn] = useState<Detent>('peek');
  const detent = controlled ?? own, setDetent = onDetent ?? setOwn;
  // The CSS overlay works everywhere; the browser's own full screen needs a tap and iOS lacks it.
  const [full, setFull] = useState(false);
  const toggleFull = () => {
    if (!full) void document.documentElement.requestFullscreen?.().catch(() => undefined);
    else if (document.fullscreenElement) void document.exitFullscreen();
    setFull(!full);
  };
  useEffect(() => () => { if (document.fullscreenElement) void document.exitFullscreen(); }, []);
  // index.css hides the app's own bars while the editor fills the screen
  useEffect(() => {
    document.documentElement.toggleAttribute('data-editor-full', full && !compact);
    return () => document.documentElement.removeAttribute('data-editor-full');
  }, [full, compact]);
  // fit the first screen: everything above the frame (app bar, breadcrumb, title) plus the page's bottom padding
  const frame = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const el = frame.current;
    if (!el || full || compact) return;
    const fit = () => el.style.setProperty('--chrome', `${Math.round(el.getBoundingClientRect().top + window.scrollY) + 32}px`);
    fit();
    window.addEventListener('resize', fit);
    return () => window.removeEventListener('resize', fit);
  }, [full, compact]);
  // phones: the tool title, file card and mode switch fill the first screen, so bring the editor up under the app bar
  useEffect(() => {
    if (!compact) return;
    // wait for the first page to lay out: scrolling earlier is clamped by a page that is still short
    let id = requestAnimationFrame(() => { id = requestAnimationFrame(() => frame.current?.scrollIntoView({ block: 'start' })); });
    return () => cancelAnimationFrame(id);
  }, [compact]);
  if (compact) {
    return (
      <div ref={frame} style={{ '--peek': `${sheetHeader ? 132 : 72}px` } as React.CSSProperties} className={`grid scroll-mt-[calc(64px+var(--safe-t,0px))] grid-cols-[minmax(0,1fr)] gap-3 ${detent === 'closed' ? '' : detent === 'peek' ? 'pb-[calc(var(--peek)+var(--safe-b,0px)+32px)]' : 'pb-[56dvh]'}`}>
        <div className="flex items-center gap-2">
          <span className="flex-1 font-mono text-[12px] text-muted">{status}</span>
          <Button size="sm" busy={exportBusy} disabled={exportDisabled} onClick={onExport} icon={<ArrowDown />}>{exportLabel}</Button>
        </div>
        {toolbar}
        {rail && <nav aria-label="Pages">{rail}</nav>}
        <div className="relative overflow-hidden rounded-[20px] bg-desk">{canvas}</div>
        {below}
        {inspector && detent !== 'closed' && (
          <Sheet dismissible label={inspectorTitle} detent={detent} onDetent={setDetent} peek={sheetHeader ? 132 : 72}
            header={<><p className="text-[15px] font-medium tracking-[-0.01em]">{inspectorTitle}</p>{sheetHeader}</>}>
            <div className="grid gap-4 pt-1">{inspector}</div>
          </Sheet>
        )}
      </div>
    );
  }
  return (
    <div ref={frame} className={`flex flex-col overflow-hidden bg-surface ${full ? 'fixed inset-0 z-40 pt-[var(--safe-t)] pb-[var(--safe-b)]' : 'h-[calc(100dvh-var(--chrome,0px))] min-h-[520px] rounded-[20px]'}`}>
      <div className="flex h-12 shrink-0 items-center gap-2 px-3 shadow-[0_1px_0_var(--line)]">
        <div role="tablist" aria-label="Open files" className="flex min-w-0 flex-1 gap-1 overflow-x-auto no-scrollbar">
          {tabs.map((t) => (
            <div key={t.id} className={`flex shrink-0 items-center rounded-full text-[13px] ${t.id === activeTab ? 'bg-raised text-fg shadow-[inset_0_0_0_1px_var(--line)]' : 'text-muted hover:text-fg'}`}>
              <button role="tab" aria-selected={t.id === activeTab} onClick={() => onTab(t.id)} className="h-8 max-w-[200px] truncate rounded-full pr-2 pl-3.5 pointer-coarse:h-10">{t.name}</button>
              {onCloseTab && <button aria-label={`Close ${t.name}`} onClick={() => onCloseTab(t.id)} className="mr-1 grid size-6 place-items-center rounded-full text-faint hover:text-fg pointer-coarse:size-9"><X className="size-3.5" /></button>}
            </div>
          ))}
        </div>
        {status && <span className="hidden font-mono text-[12px] text-muted sm:inline">{status}</span>}
        <button type="button" onClick={toggleFull} aria-pressed={full} aria-label={full ? 'Exit full screen' : 'Full screen'} title={full ? 'Exit full screen' : 'Full screen'}
          className="grid size-9 shrink-0 place-items-center rounded-full text-muted active:bg-surface-2 hover:text-fg pointer-coarse:size-11">
          {full ? <Minimize2 className="size-4" /> : <Maximize2 className="size-4" />}
        </button>
        <Button size="sm" busy={exportBusy} disabled={exportDisabled} onClick={onExport} icon={<ArrowDown />}>{exportLabel}</Button>
      </div>
      <div className="flex min-h-0 flex-1">
        {rail && <aside aria-label="Pages" className="w-[132px] shrink-0 overflow-y-auto p-3 shadow-[1px_0_0_var(--line)] no-scrollbar">{rail}</aside>}
        <div className="relative min-w-0 flex-1 bg-desk">
          {canvas}
          {toolbar}
        </div>
        {inspector && <aside aria-label={inspectorTitle} className="w-[300px] shrink-0 overflow-y-auto bg-surface p-4 shadow-[-1px_0_0_var(--line)]">{inspector}</aside>}
      </div>
    </div>
  );
}
