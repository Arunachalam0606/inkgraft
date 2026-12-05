import type { LucideIcon } from 'lucide-react';
import type { ReactNode } from 'react';
import { useCompact } from '../Sheet';

export interface EditorTool { id: string; label: string; icon: LucideIcon; shortcut?: string; disabled?: boolean; /** caption under the icon on phones */ short?: string }
export interface PhoneAction { id: string; label: string; icon: LucideIcon; on?: boolean; onClick: () => void }

const btn = 'grid size-10 place-items-center rounded-full transition-[background-color,color,transform] duration-150 active:scale-[0.94] disabled:opacity-30 pointer-coarse:size-11';

/** The text-editing shortcuts (Type, Bold, A-, A+, Underline, More) in the phone sheet's header. */
export function PhoneActions({ actions }: { actions: PhoneAction[] }) {
  return (
    <div role="toolbar" aria-label="Selection actions" className="mt-2 flex justify-between">
      {actions.map(({ id, label, icon: Icon, on, onClick }) => (
        <button key={id} type="button" aria-label={label} aria-pressed={on} onClick={onClick} className={`${btn} flex-1 ${on ? 'bg-fg text-bg' : 'text-muted active:bg-surface-2'}`}><Icon className="size-[18px]" /></button>
      ))}
    </div>
  );
}

/**
 * The tool switcher: a pill floating over the canvas with one button per tool, the active one inverted
 * (`bg-fg text-bg`). On phones it is a card in the page flow with captioned tools and the caller's `controls`.
 */
export function ToolBar({ tools, active, onSelect, controls }: {
  tools: EditorTool[]; active: string; onSelect: (id: string) => void;
  /** phones only: a row under the tools (undo, redo, zoom) */
  controls?: ReactNode;
}) {
  const compact = useCompact();
  if (compact) {
    return (
      <div className="rounded-[20px] bg-raised p-1.5 shadow-[inset_0_0_0_1px_var(--line)]">
        <div role="toolbar" aria-label="Tools" className="grid grid-cols-6 gap-1">
          {tools.map(({ id, label, short, icon: Icon, disabled }) => (
            <button key={id} type="button" disabled={disabled} aria-label={label} aria-pressed={id === active} onClick={() => onSelect(id)}
              className={`grid h-14 min-w-0 content-center justify-items-center gap-1 rounded-[14px] text-[11px] transition-[background-color,color,transform] duration-150 active:scale-[0.96] disabled:opacity-30 ${id === active ? 'bg-fg text-bg' : 'text-muted active:bg-surface-2'}`}>
              <Icon className="size-[18px]" />{short ?? label}
            </button>
          ))}
        </div>
        {controls}
      </div>
    );
  }
  return (
    <div role="toolbar" aria-label="Tools" className="absolute top-3 left-1/2 z-10 flex -translate-x-1/2 gap-0.5 rounded-full bg-raised p-1 shadow-[0_0_0_1px_var(--line),0_12px_32px_-12px_#0000004d]">
      {tools.map(({ id, label, icon: Icon, shortcut, disabled }) => (
        <button key={id} type="button" disabled={disabled} aria-label={label} aria-pressed={id === active} title={shortcut ? `${label} (${shortcut})` : label} onClick={() => onSelect(id)}
          className={`${btn} ${id === active ? 'bg-fg text-bg' : 'text-muted hover:bg-surface hover:text-fg active:bg-surface-2'}`}><Icon className="size-[18px]" /></button>
      ))}
    </div>
  );
}
