import { AnimatePresence, motion } from 'motion/react';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';

export interface MenuItem { id: string; label: string; hint?: string; danger?: boolean; disabled?: boolean; onSelect: () => void }

/**
 * Right-click menu over `children`, styled like the Select popover. Arrow keys move, Enter picks, Escape or an
 * outside click closes. Long-press is left to the OS: touch users get the inspector instead.
 */
export function ContextMenu({ items, children, className = '' }: { items: MenuItem[] | ((e: React.MouseEvent) => MenuItem[]); children: ReactNode; className?: string }) {
  const [at, setAt] = useState<{ x: number; y: number; items: MenuItem[] }>();
  const [active, setActive] = useState(0);
  const list = useRef<HTMLUListElement>(null);

  useEffect(() => {
    if (!at) return;
    list.current?.focus();
    const close = (e: Event) => { if (!(e.target instanceof Node && list.current?.contains(e.target))) setAt(undefined); };
    window.addEventListener('pointerdown', close); window.addEventListener('blur', close); window.addEventListener('scroll', close, true);
    return () => { window.removeEventListener('pointerdown', close); window.removeEventListener('blur', close); window.removeEventListener('scroll', close, true); };
  }, [at]);

  const pick = (it?: MenuItem) => { if (it && !it.disabled) { setAt(undefined); it.onSelect(); } };
  const onKey = (e: React.KeyboardEvent) => {
    if (!at) return;
    const n = at.items.length, step = (d: number) => { let i = active; for (let k = 0; k < n; k++) { i = (i + d + n) % n; if (!at.items[i].disabled) break; } setActive(i); };
    if (e.key === 'ArrowDown') { e.preventDefault(); step(1); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); step(-1); }
    else if (e.key === 'Enter') { e.preventDefault(); pick(at.items[active]); }
    else if (e.key === 'Escape') { e.preventDefault(); setAt(undefined); }
  };
  // keep the menu inside the window
  const x = at ? Math.min(at.x, window.innerWidth - 220) : 0, y = at ? Math.min(at.y, window.innerHeight - at.items.length * 40 - 16) : 0;

  return (
    <div className={className} onContextMenu={(e) => { const its = typeof items === 'function' ? items(e) : items; if (!its.length) return; e.preventDefault(); setActive(Math.max(0, its.findIndex((i) => !i.disabled))); setAt({ x: e.clientX, y: e.clientY, items: its }); }}>
      {children}
      {createPortal(
        <AnimatePresence>
          {at && (
            <motion.ul ref={list} role="menu" tabIndex={-1} onKeyDown={onKey} initial={{ opacity: 0, scale: 0.96 }} animate={{ opacity: 1, scale: 1 }} exit={{ opacity: 0, transition: { duration: 0.1 } }}
              transition={{ duration: 0.14, ease: [0.23, 1, 0.32, 1] }} style={{ position: 'fixed', left: x, top: y, transformOrigin: 'top left' }}
              className="z-[80] w-[208px] rounded-[14px] bg-raised p-1.5 shadow-[0_0_0_1px_var(--line),0_24px_48px_-16px_#0000004d] outline-none">
              {at.items.map((it, i) => (
                <li key={it.id} role="menuitem" aria-disabled={it.disabled || undefined} onPointerMove={() => !it.disabled && setActive(i)} onClick={() => pick(it)}
                  className={`flex min-h-[36px] cursor-pointer items-center gap-2.5 rounded-[9px] px-2.5 text-[14px] ${i === active ? 'bg-surface' : ''} ${it.danger ? 'text-danger' : ''} ${it.disabled ? 'cursor-not-allowed opacity-40' : ''}`}>
                  <span className="min-w-0 flex-1 truncate">{it.label}</span>
                  {it.hint && <small className="font-mono text-[11px] text-faint">{it.hint}</small>}
                </li>
              ))}
            </motion.ul>
          )}
        </AnimatePresence>,
        document.body,
      )}
    </div>
  );
}
