import { Star } from 'lucide-react';
import type { Tool } from '../lib/registry';
import { starred, toggleStar } from '../lib/prefs';
import { openTool } from './CommandPalette';

export function ToolRow({ tool }: { tool: Tool }) {
  const stars = starred.use();
  const on = stars.includes(tool.id);
  const Icon = tool.icon;
  return (
    <div className={`group relative flex gap-4 rounded-[14px] p-4 transition-colors duration-150 ${tool.ready ? 'cursor-pointer hover:bg-surface active:bg-surface-2' : 'opacity-55'}`} title={tool.desc}>
      <span className="grid size-11 shrink-0 place-items-center rounded-xl bg-surface-2">
        <Icon className="size-[19px]" strokeWidth={1.75} />
      </span>
      <span className="min-w-0 flex-1 pr-8">
        {/* stretched button: the whole row is one keyboard target */}
        <button onClick={() => openTool(tool)} disabled={!tool.ready}
          className="flex items-center gap-2 text-left text-[15px] font-medium tracking-[-0.01em] text-fg after:absolute after:inset-0 after:rounded-[14px]">
          {tool.name}
          {!tool.ready && <span className="rounded-full bg-surface-2 px-1.5 font-mono text-[10px] font-normal text-faint">Soon</span>}
        </button>
        <span className="mt-1 line-clamp-2 block text-[13.5px] leading-snug text-muted">{tool.desc}</span>
      </span>
      {tool.ready && (
        <button onClick={(e) => { e.stopPropagation(); toggleStar(tool.id); }} aria-label={on ? `Unstar ${tool.name}` : `Star ${tool.name}`} aria-pressed={on}
          className={`absolute top-2 right-2 z-10 grid size-9 place-items-center rounded-full transition-[color,opacity] duration-150 ${on ? 'text-warning' : 'text-faint hover:text-fg pointer-fine:opacity-0 pointer-fine:group-hover:opacity-100 pointer-fine:focus-visible:opacity-100'}`}>
          <Star className="size-4" fill={on ? 'currentColor' : 'none'} />
        </button>
      )}
    </div>
  );
}
