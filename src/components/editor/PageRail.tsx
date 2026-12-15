import type { PDFDocumentProxy } from 'pdfjs-dist';
import { useEffect, useRef } from 'react';
import { Thumb } from '../ui';

/** Page thumbnails down the left edge (or a swipeable strip when `horizontal`); the current page wears a 2px ink ring and edited pages a dot. */
export function PageRail({ doc, count, current, onSelect, edited, horizontal }: { doc: PDFDocumentProxy; count: number; current: number; onSelect: (page: number) => void; edited?: Set<number>; horizontal?: boolean }) {
  const list = useRef<HTMLOListElement>(null);
  useEffect(() => {
    if (horizontal) list.current?.children[current - 1]?.scrollIntoView({ inline: 'nearest', block: 'nearest' });
  }, [current, horizontal]);
  return (
    <ol ref={list} className={horizontal ? 'flex snap-x gap-2 overflow-x-auto p-0.5 no-scrollbar' : 'grid gap-3'}>
      {Array.from({ length: count }, (_, i) => i + 1).map((n) => (
        <li key={n} className={horizontal ? 'w-14 shrink-0 snap-start' : undefined}>
          <button onClick={() => onSelect(n)} aria-label={`Page ${n}`} aria-current={n === current ? 'page' : undefined} className="group grid w-full gap-1.5 text-center">
            <span className={`block overflow-hidden rounded-[6px] transition-shadow duration-150 ${n === current ? 'shadow-[0_0_0_2px_var(--ink)]' : 'shadow-[0_0_0_1px_var(--line)] group-hover:shadow-[0_0_0_1px_var(--line-strong)]'}`}>
              <Thumb doc={doc} page={n} width={horizontal ? 120 : 220} />
            </span>
            <span className="flex items-center justify-center gap-1 font-mono text-[11px] text-muted">{n}{edited?.has(n) && <i role="img" aria-label="edited" className="size-1.5 rounded-full bg-accent" />}</span>
          </button>
        </li>
      ))}
    </ol>
  );
}
