import { useState, type ReactNode } from 'react';
import { Sheet, useCompact, type Detent } from './Sheet';

/**
 * A loaded tool: the work fills the width on the left, options sit in a sticky panel on the right.
 * On phones (<768px) the options move into a bottom sheet that rests at a peek showing the title and the
 * main action, and drags up to half or full height.
 */
export function Workspace({ main, options, action, title = 'Options', note }: {
  main: ReactNode; options?: ReactNode; action?: ReactNode; title?: string; note?: ReactNode;
}) {
  const compact = useCompact();
  const [detent, setDetent] = useState<Detent>('peek');
  if (!options && !action) return <div className="min-w-0">{main}</div>;

  if (compact) {
    return (
      <>
        <div className="min-w-0 pb-[180px]">{main}</div>
        <Sheet label={title} detent={detent} onDetent={setDetent}
          header={<div className="grid gap-3"><p className="text-[17px] font-medium tracking-[-0.02em]">{title}</p>{action}</div>}>
          <div className="grid gap-5 pt-1">
            {options}
            {note && <div className="text-[13.5px] leading-relaxed text-muted">{note}</div>}
          </div>
        </Sheet>
      </>
    );
  }

  return (
    <div className="grid items-start gap-6 md:grid-cols-[minmax(0,1fr)_300px] lg:grid-cols-[minmax(0,1fr)_360px]">
      <div className="min-w-0">{main}</div>
      <aside aria-label={title} className="sticky top-6 grid gap-5 rounded-[20px] bg-surface p-5">
        <p className="text-[17px] font-medium tracking-[-0.02em]">{title}</p>
        {options}
        {note && <div className="text-[13.5px] leading-relaxed text-muted">{note}</div>}
        {action}
      </aside>
    </div>
  );
}
