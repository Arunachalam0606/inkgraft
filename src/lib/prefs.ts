import { useSyncExternalStore } from 'react';

// Per-viewer conveniences (starred tools, recent tools, theme). Storage can throw in private windows: fail soft.
const read = <T,>(k: string, d: T): T => { try { const v = localStorage.getItem(k); return v ? (JSON.parse(v) as T) : d; } catch { return d; } };
const write = (k: string, v: unknown) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch { /* not persisted */ } };

function store<T>(key: string, initial: T) {
  let value = read(key, initial);
  const ls = new Set<() => void>();
  // A change made in another tab (History switched off, for one) applies here too.
  if (typeof window !== 'undefined') window.addEventListener('storage', (e) => { if (e.key === key) { value = read(key, initial); ls.forEach((l) => l()); } });
  return {
    get: () => value,
    set(next: T) { value = next; write(key, next); ls.forEach((l) => l()); },
    use: () => useSyncExternalStore((l) => { ls.add(l); return () => ls.delete(l); }, () => value),
  };
}

export const starred = store<string[]>('ig.starred', []);
export const recent = store<string[]>('ig.recent', []);
export type ThemePref = 'dark' | 'light' | 'system';
export const theme = store<ThemePref>('ig.theme', 'system');
/** Meaning-based (embedding) search in Chat: finds passages in any language, one-time ~118 MB download. */
export const semanticSearch = store<boolean>('ig.semanticSearch', true);
/** Language of generated answers and summaries: 'doc' (same as the document) or a language code from lang.ts. */
export const replyLanguage = store<string>('ig.replyLanguage', 'doc');

/** History of files and results on this device: 'ask' until the person chooses, then 'on' or 'off'. Only this flag lives in localStorage; the files are in IndexedDB. */
export type HistoryMode = 'ask' | 'on' | 'off';
export const historyMode = store<HistoryMode>('ig.history', 'ask');

export const toggleStar = (id: string) => {
  const s = starred.get();
  starred.set(s.includes(id) ? s.filter((x) => x !== id) : [...s, id]);
};
export const pushRecent = (id: string) => recent.set([id, ...recent.get().filter((x) => x !== id)].slice(0, 8));

const dark = typeof matchMedia === 'function' ? matchMedia('(prefers-color-scheme: dark)') : undefined;
export const resolveTheme = (t: ThemePref) => (t === 'system' ? (dark?.matches ? 'dark' : 'light') : t);

/** The theme actually on screen (System resolved), for canvas code that needs real colours. */
export const shownTheme = store<'dark' | 'light'>('ig.shown', 'light');

export function applyTheme(t: ThemePref) {
  const r = resolveTheme(t);
  if (shownTheme.get() !== r) shownTheme.set(r);
  document.documentElement.dataset.theme = r;
  document.querySelector('meta[name="theme-color"]')?.setAttribute('content', r === 'dark' ? '#08110d' : '#ffffff');
}
applyTheme(theme.get());
dark?.addEventListener('change', () => { if (theme.get() === 'system') applyTheme('system'); });
