import type { ReactNode } from 'react';

/** A titled block of inspector rows. The first block usually carries a status line instead of a title. */
export function InspectorSection({ title, aside, children }: { title?: string; aside?: ReactNode; children: ReactNode }) {
  return (
    <section className="grid gap-3 border-t border-line pt-4 first:border-t-0 first:pt-0">
      {title && <header className="flex items-center justify-between"><h3 className="text-[13px] font-medium">{title}</h3>{aside}</header>}
      {children}
    </section>
  );
}

/** One labelled row: label 12px muted, the control under it. `cols` places two controls side by side. */
export function InspectorRow({ label, children, cols = 1 }: { label: string; children: ReactNode; cols?: 1 | 2 }) {
  return (
    <div className="grid gap-1.5">
      <span className="text-[12px] text-muted">{label}</span>
      <div className={cols === 2 ? 'grid grid-cols-2 gap-2' : 'grid'}>{children}</div>
    </div>
  );
}

/** Text or number field at inspector scale: radius 10, `bg-surface`, 36px tall. */
export function InspectorInput({ label, ...props }: { label: string } & React.InputHTMLAttributes<HTMLInputElement>) {
  return (
    <input dir="auto" aria-label={label} {...props}
      className={`h-9 w-full rounded-[10px] bg-surface-2 px-3 text-[13.5px] text-fg tabular-nums outline-none placeholder:text-faint pointer-coarse:h-11 ${props.className ?? ''}`} />
  );
}

/** A confirmation line such as "Georgia, from the PDF. Every glyph present." */
export function InspectorNote({ tone = 'ok', children }: { tone?: 'ok' | 'warn'; children: ReactNode }) {
  return <p className={`rounded-[10px] px-3 py-2.5 text-[13px] leading-snug ${tone === 'ok' ? 'bg-mint-wash text-fg' : 'bg-surface-2 text-warning'}`}>{children}</p>;
}
