import type { LucideIcon } from 'lucide-react';
import { useCompact } from '../Sheet';

export interface EditorTool { id: string; label: string; icon: LucideIcon; shortcut?: string; disabled?: boolean }

/**
 * The tool switcher floating over the canvas: a pill with one button per tool, the active one inverted
 * (`bg-fg text-bg`). On phones it becomes a bar along the bottom edge (above the inspector sheet's peek) that
 * carries `phoneActions`, the text-editing shortcuts (Keyboard, Bold, A-, A+, Underline, More), instead.
 */
export function ToolBar({ tools, active, onSelect, phoneActions }: {
  tools: EditorTool[]; active: string; onSelect: (id: string) => void;
  phoneActions?: { id: string; label: string; icon: LucideIcon; on?: boolean; onClick: () => void }[];
}) {
  const compact = useCompact();
  const btn = 'grid size-10 place-items-center rounded-full transition-[background-color,color,transform] duration-150 active:scale-[0.94] disabled:opacity-30 pointer-coarse:size-11';
  if (compact && phoneActions) {
    return (
      <div role="toolbar" aria-label="Text formatting" className="absolute inset-x-3 bottom-[88px] z-10 flex justify-between rounded-full bg-raised p-1 shadow-[0_0_0_1px_var(--line),0_12px_32px_-12px_#0000004d]">
        {phoneActions.map(({ id, label, icon: Icon, on, onClick }) => (
          <button key={id} type="button" aria-label={label} aria-pressed={on} onClick={onClick} className={`${btn} flex-1 ${on ? 'bg-fg text-bg' : 'text-muted active:bg-surface-2'}`}><Icon className="size-[18px]" /></button>
        ))}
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
