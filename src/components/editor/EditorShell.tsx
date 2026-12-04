import { ArrowDown, Maximize2, Minimize2, X } from 'lucide-react';
import { useEffect, useState, type ReactNode } from 'react';
import { Button } from '../ui';
import { Sheet, useCompact, type Detent } from '../Sheet';

export interface EditorTab { id: string; name: string }

/**
 * The editor frame: a top bar with the open files as tabs and the Export pill, a page rail on the left, the
 * canvas in the middle and an inspector on the right. Below 768px the rail is hidden and the inspector becomes
 * a bottom Sheet that rests at a peek showing `inspectorTitle`. Everything is passed in, so the editing logic
 * stays with the caller.
 */
export function EditorShell({ tabs, activeTab, onTab, onCloseTab, onExport, exportLabel = 'Export PDF', exportBusy, exportDisabled, status, rail, canvas, toolbar, inspector, inspectorTitle = 'Properties', detent: controlled, onDetent }: {
  tabs: EditorTab[]; activeTab: string; onTab: (id: string) => void; onCloseTab?: (id: string) => void;
  onExport: () => void; exportLabel?: string; exportBusy?: boolean; exportDisabled?: boolean;
  /** Mono note on the right of the top bar, e.g. "Edited · not uploaded". */
  status?: ReactNode;
  rail?: ReactNode; canvas: ReactNode; toolbar?: ReactNode; inspector?: ReactNode; inspectorTitle?: string;
  /** Controlled sheet position on phones; without it the shell keeps its own. */
  detent?: Detent; onDetent?: (d: Detent) => void;
}) {
  const compact = useCompact();
  const [own, setOwn] = useState<Detent>('peek');
  const detent = controlled ?? own, setDetent = onDetent ?? setOwn;
  // phones start full screen. The CSS overlay works everywhere; the browser's own full screen needs a tap and iOS lacks it.
  const [full, setFull] = useState(() => matchMedia('(max-width: 767px)').matches);
  const toggleFull = () => {
    if (!full) void document.documentElement.requestFullscreen?.().catch(() => undefined);
    else if (document.fullscreenElement) void document.exitFullscreen();
    setFull(!full);
  };
  useEffect(() => () => { if (document.fullscreenElement) void document.exitFullscreen(); }, []);
  // index.css hides the app's own bars while the editor fills the screen
  useEffect(() => {
    document.documentElement.toggleAttribute('data-editor-full', full);
    return () => document.documentElement.removeAttribute('data-editor-full');
  }, [full]);
  return (
    <div className={`flex flex-col overflow-hidden bg-surface ${full ? 'fixed inset-0 z-40 pt-[var(--safe-t)] pb-[var(--safe-b)]' : 'h-[calc(100dvh-var(--chrome,0px))] min-h-[520px] rounded-[20px] max-md:h-auto max-md:min-h-0 max-md:flex-1'}`}>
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
        {rail && !compact && <aside aria-label="Pages" className="w-[132px] shrink-0 overflow-y-auto p-3 shadow-[1px_0_0_var(--line)] no-scrollbar">{rail}</aside>}
        <div className="relative min-w-0 flex-1 bg-desk">
          {canvas}
          {toolbar}
        </div>
        {inspector && !compact && <aside aria-label={inspectorTitle} className="w-[300px] shrink-0 overflow-y-auto bg-surface p-4 shadow-[-1px_0_0_var(--line)]">{inspector}</aside>}
      </div>
      {inspector && compact && (
        <Sheet label={inspectorTitle} detent={detent} onDetent={setDetent} peek={72} header={<p className="text-[15px] font-medium tracking-[-0.01em]">{inspectorTitle}</p>}>
          <div className="grid gap-4 pt-1">{inspector}</div>
        </Sheet>
      )}
    </div>
  );
}
