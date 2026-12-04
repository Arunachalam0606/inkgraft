import { AnimatePresence, motion } from 'motion/react';
import { REPO_URL } from '../lib/site';
import { ChevronRight, Clock, CircleHelp, LayoutDashboard, Search, Star } from 'lucide-react';
import { useState } from 'react';
import { CATEGORIES, TOOLS, toolById, toolHref } from '../lib/registry';
import { navigate, usePath } from '../lib/router';
import { applyTheme, recent, starred, theme } from '../lib/prefs';
import { Logo } from './Logo';
import { Segmented } from './ui';
import { openTool } from './CommandPalette';

// lucide dropped brand marks: GitHub's own mark, inline
const GithubMark = () => (
  <svg viewBox="0 0 16 16" className="size-[17px]" fill="currentColor" aria-hidden><path d="M8 0C3.58 0 0 3.58 0 8c0 3.54 2.29 6.53 5.47 7.59.4.07.55-.17.55-.38 0-.19-.01-.82-.01-1.49-2.01.37-2.53-.49-2.69-.94-.09-.23-.48-.94-.82-1.13-.28-.15-.68-.52-.01-.53.63-.01 1.08.58 1.23.82.72 1.21 1.87.87 2.33.66.07-.52.28-.87.51-1.07-1.78-.2-3.64-.89-3.64-3.95 0-.87.31-1.59.82-2.15-.08-.2-.36-1.02.08-2.12 0 0 .67-.21 2.2.82.64-.18 1.32-.27 2-.27.68 0 1.36.09 2 .27 1.53-1.04 2.2-.82 2.2-.82.44 1.1.16 1.92.08 2.12.51.56.82 1.27.82 2.15 0 3.07-1.87 3.75-3.65 3.95.29.25.54.73.54 1.48 0 1.07-.01 1.93-.01 2.2 0 .21.15.46.55.38A8.01 8.01 0 0 0 16 8c0-4.42-3.58-8-8-8z"/></svg>
);

const isMac = /Mac|iPhone|iPad/.test(navigator.platform);

function NavItem({ icon: Icon, label, active, onClick, count }: { icon: typeof Star; label: string; active?: boolean; onClick: () => void; count?: number }) {
  return (
    <button onClick={onClick} aria-current={active ? 'page' : undefined}
      className={`flex w-full items-center gap-3 rounded-[10px] px-3 py-2 text-[14px] transition-colors duration-150 pointer-coarse:min-h-11 ${active ? 'bg-surface-2 text-fg' : 'text-muted hover:bg-surface hover:text-fg active:bg-surface-2'}`}>
      <Icon className="size-[17px]" />
      <span className="flex-1 text-left">{label}</span>
      {count !== undefined && count > 0 && <span className="font-mono text-[12px] text-faint tabular-nums">{count}</span>}
    </button>
  );
}

export function Sidebar({ onSearch, onNavigate, onTour }: { onSearch: () => void; onNavigate?: () => void; onTour: () => void }) {
  const path = usePath();
  const stars = starred.use();
  const recents = recent.use();
  const th = theme.use();
  const [openCat, setOpenCat] = useState<string | null>(null);
  const go = (to: string) => { navigate(to); onNavigate?.(); };

  return (
    <nav aria-label="Main" className="flex h-full flex-col gap-1 overflow-y-auto px-3 pb-4 no-scrollbar">
      <button onClick={() => go('/')} className="mx-2 mt-5 mb-4 self-start" aria-label="inkgraft home"><Logo /></button>

      <button onClick={onSearch} className="group mb-3 flex items-center gap-2.5 rounded-[10px] bg-surface px-3 py-2.5 text-[14px] text-faint shadow-[inset_0_0_0_1px_var(--line)] transition-colors hover:text-muted pointer-coarse:min-h-11">
        <Search className="size-4" /><span className="flex-1 text-left">Search tools</span>
        <kbd className="hidden rounded-md border border-line px-1.5 font-mono text-[11px] [@media(pointer:fine)]:inline">{isMac ? '⌘' : 'Ctrl'} K</kbd>
      </button>

      <NavItem icon={LayoutDashboard} label="Dashboard" active={path === '/'} onClick={() => go('/')} />
      <NavItem icon={Clock} label="Recent" active={path === '/recent'} onClick={() => go('/recent')} count={recents.length} />
      <NavItem icon={Star} label="Starred" active={path === '/starred'} onClick={() => go('/starred')} count={stars.length} />

      <p className="mt-6 mb-1 px-3 font-mono text-[11px] tracking-wide text-faint uppercase">Tools</p>
      {CATEGORIES.map((c) => {
        const tools = TOOLS.filter((t) => t.category === c.id);
        const open = openCat === c.id;
        return (
          <div key={c.id}>
            <button
              onClick={() => setOpenCat(open ? null : c.id)} aria-expanded={open}
              className="flex w-full items-center gap-2 rounded-[10px] px-3 py-2 text-[14px] text-muted transition-colors hover:bg-surface hover:text-fg pointer-coarse:min-h-11"
            >
              <span className="flex-1 text-left">{c.name}</span>
              <span className="font-mono text-[12px] text-faint tabular-nums">{tools.filter((t) => t.ready).length}/{tools.length}</span>
              <ChevronRight className={`size-4 text-faint transition-transform duration-200 ease-out ${open ? 'rotate-90' : ''}`} />
            </button>
            <AnimatePresence initial={false}>
              {open && (
                <motion.ul initial={{ height: 0, opacity: 0 }} animate={{ height: 'auto', opacity: 1 }} exit={{ height: 0, opacity: 0 }} transition={{ duration: 0.2, ease: [0.23, 1, 0.32, 1] }} className="overflow-hidden">
                  {tools.map((t) => (
                    <li key={t.id}>
                      <button
                        onClick={() => { if (t.ready) { openTool(t); onNavigate?.(); } }} disabled={!t.ready}
                        className={`ml-4 flex w-[calc(100%-1rem)] items-center gap-2 border-l border-line py-1.5 pl-4 text-left text-[13px] pointer-coarse:py-2.5 transition-colors ${path === toolHref(t) ? 'border-accent text-fg' : t.ready ? 'text-muted hover:text-fg' : 'text-faint'}`}
                      >
                        <span className="flex-1 truncate">{t.name}</span>
                        {!t.ready && <span className="mr-2 text-[10px]">Soon</span>}
                      </button>
                    </li>
                  ))}
                </motion.ul>
              )}
            </AnimatePresence>
          </div>
        );
      })}

      {stars.length > 0 && (
        <>
          <p className="mt-6 mb-1 px-3 font-mono text-[11px] tracking-wide text-faint uppercase">Starred</p>
          {stars.map((id) => { const t = toolById(id); return t && <NavItem key={id} icon={t.icon} label={t.name} active={path === toolHref(t)} onClick={() => { openTool(t); onNavigate?.(); }} />; })}
        </>
      )}

      <div className="mt-auto flex flex-col gap-3 pt-6">
        <Segmented id="theme" label="Theme" size="sm" value={th} onChange={(v) => { theme.set(v); applyTheme(v); }}
          options={[{ value: 'light', label: 'Light' }, { value: 'dark', label: 'Dark' }, { value: 'system', label: 'System' }]} />
        <button onClick={onTour} className="flex items-center gap-3 rounded-[10px] px-3 py-2 text-[14px] text-muted transition-colors hover:bg-surface hover:text-fg pointer-coarse:min-h-11"><CircleHelp className="size-[17px]" />Take the tour</button>
        {REPO_URL && <a href={REPO_URL} target="_blank" rel="noreferrer" className="flex items-center gap-3 rounded-[10px] px-3 py-2 text-[14px] text-muted transition-colors hover:bg-surface hover:text-fg pointer-coarse:min-h-11"><GithubMark />Source on GitHub</a>}
      </div>
    </nav>
  );
}
