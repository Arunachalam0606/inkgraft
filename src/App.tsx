import { AnimatePresence, MotionConfig, motion } from 'motion/react';
import { REPO_URL } from './lib/site';
import { Clock, Home, LayoutGrid, Menu, Search, Star, X } from 'lucide-react';
import { Suspense, lazy, useEffect, useState } from 'react';
import { Sidebar } from './components/Sidebar';
import { CommandPalette } from './components/CommandPalette';
import { LogoMark } from './components/Logo';
import { useBackClose } from './components/Sheet';
import Dashboard from './pages/Dashboard';
import ListPage from './pages/ListPage';
import { navigate, usePath } from './lib/router';
import { recent, starred, toured } from './lib/prefs';
import { Walkthrough } from './components/Walkthrough';
import { toolById } from './lib/registry';

const ToolPage = lazy(() => import('./pages/ToolPage'));

function Route({ path }: { path: string }) {
  const stars = starred.use();
  const recents = recent.use();
  if (path === '/recent') return <ListPage title="Recent" ids={recents} empty="Tools you open show up here, on this device only." />;
  if (path === '/starred') return <ListPage title="Starred" ids={stars} empty="Star a tool with the ☆ on its row to keep it here." />;
  const m = path.match(/^\/tools\/([a-z0-9-]+)\/?$/);
  const tool = m && toolById(m[1]);
  if (tool?.ready) return <Suspense fallback={<div className="p-10 text-muted">Loading…</div>}><ToolPage tool={tool} /></Suspense>;
  return <Dashboard />;
}

/** The current page's large title, and whether it has scrolled out of view (for the compact top bar). */
function useLargeTitle(path: string) {
  const [state, setState] = useState({ text: '', gone: false });
  useEffect(() => {
    setState({ text: '', gone: false });
    let io: IntersectionObserver | undefined, timer: number, tries = 0;
    const find = () => {
      const h = document.querySelector('[data-large-title]');
      if (!h) { if (tries++ < 30) timer = window.setTimeout(find, 50); return; }
      io = new IntersectionObserver(([e]) => setState({ text: h.textContent ?? '', gone: !e.isIntersecting && e.boundingClientRect.top < 0 }), { rootMargin: '-52px 0px 0px 0px' });
      io.observe(h);
    };
    find();
    return () => { clearTimeout(timer); io?.disconnect(); };
  }, [path]);
  return state;
}

export default function App() {
  const path = usePath();
  const [palette, setPalette] = useState(false);
  const [drawer, setDrawer] = useState(false);
  const [tour, setTour] = useState(() => !toured.get());
  const title = useLargeTitle(path);
  useBackClose(drawer, () => setDrawer(false));

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') { e.preventDefault(); setPalette((p) => !p); }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);
  useEffect(() => setDrawer(false), [path]);

  const tab = (label: string, Icon: typeof Home, on: boolean, onClick: () => void) => (
    <button key={label} onClick={onClick} aria-current={on ? 'page' : undefined}
      className={`flex min-h-14 flex-1 flex-col items-center justify-center gap-0.5 text-[11px] font-medium transition-colors active:text-fg ${on ? 'text-fg' : 'text-muted'}`}>
      <span className={`grid h-7 w-14 place-items-center rounded-full transition-colors duration-150 ${on ? 'bg-surface-2' : ''}`}><Icon className="size-[19px]" /></span>
      {label}
    </button>
  );

  return (
    <MotionConfig reducedMotion="user">
      <div className="min-h-dvh lg:grid lg:grid-cols-[280px_1fr]">
        <aside className="sticky top-0 hidden h-dvh border-r border-line bg-bg lg:block">
          <Sidebar onSearch={() => setPalette(true)} onTour={() => setTour(true)} />
        </aside>

        {/* compact top bar: the page's large title fades in once it scrolls out */}
        <header className="sticky top-0 z-30 flex h-[calc(52px+var(--safe-t))] items-center gap-3 border-b border-line bg-bg px-4 pt-[var(--safe-t)] lg:hidden">
          <button onClick={() => navigate('/')} aria-label="inkgraft home"><LogoMark size={26} /></button>
          <span aria-hidden className={`min-w-0 flex-1 truncate text-[15px] font-medium tracking-[-0.02em] transition-opacity duration-150 ${title.gone ? 'opacity-100' : 'opacity-0'}`}>{title.text}</span>
          <button onClick={() => setPalette(true)} className="grid size-10 place-items-center rounded-full text-muted active:bg-surface-2" aria-label="Search tools"><Search className="size-5" /></button>
          <button onClick={() => setDrawer(true)} className="hidden size-10 place-items-center rounded-full text-muted active:bg-surface-2 md:grid" aria-label="Open menu"><Menu className="size-5" /></button>
        </header>
        <AnimatePresence>
          {drawer && (
            <motion.div className="fixed inset-0 z-40 lg:hidden" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} transition={{ duration: 0.18 }}>
              <div className="absolute inset-0 bg-black/50" onClick={() => setDrawer(false)} />
              <motion.aside className="absolute inset-y-0 left-0 w-full border-r border-line bg-bg pt-[var(--safe-t)] pb-[var(--safe-b)] md:w-[300px]"
                initial={{ x: '-100%' }} animate={{ x: 0 }} exit={{ x: '-100%' }} transition={{ duration: 0.32, ease: [0.32, 0.72, 0, 1] }}>
                <button onClick={() => setDrawer(false)} className="absolute top-[calc(14px+var(--safe-t))] right-3 grid size-10 place-items-center rounded-full text-muted active:bg-surface-2" aria-label="Close menu"><X className="size-5" /></button>
                <Sidebar onSearch={() => { setDrawer(false); setPalette(true); }} onNavigate={() => setDrawer(false)} onTour={() => { setDrawer(false); setTour(true); }} />
              </motion.aside>
            </motion.div>
          )}
        </AnimatePresence>

        <main className="min-w-0 pb-[calc(60px+var(--safe-b))] md:pb-0">
          <AnimatePresence mode="wait" initial={false}>
            <motion.div key={path} initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} transition={{ duration: 0.15, ease: [0.23, 1, 0.32, 1] }}>
              <Route path={path} />
            </motion.div>
          </AnimatePresence>
          <footer className="border-t border-line px-6 py-8 text-[13px] text-faint sm:px-10">
            inkgraft runs entirely in your browser. Files are processed on your device and never uploaded.{REPO_URL && <>{' '}·{' '}
            <a className="underline decoration-line-strong underline-offset-4 hover:text-fg" href={REPO_URL} target="_blank" rel="noreferrer">Open source</a></>}
          </footer>
        </main>

        <nav aria-label="Primary" className="fixed inset-x-0 bottom-0 z-30 flex border-t border-line bg-bg pb-[var(--safe-b)] md:hidden">
          {tab('Home', Home, path === '/', () => navigate('/'))}
          {tab('Tools', LayoutGrid, drawer, () => setDrawer(true))}
          {tab('Recent', Clock, path === '/recent', () => navigate('/recent'))}
          {tab('Starred', Star, path === '/starred', () => navigate('/starred'))}
        </nav>

        <Walkthrough open={tour} onClose={() => setTour(false)} />
        <CommandPalette open={palette} onClose={() => setPalette(false)} />
      </div>
    </MotionConfig>
  );
}
