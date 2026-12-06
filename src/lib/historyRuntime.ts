// The browser side of History: an IndexedDB store, and the two central hooks (file intake in Dropzone, download() in
// pdf.ts) that record a run without any tool knowing. Bytes never leave the device and never touch localStorage.
import { useSyncExternalStore } from 'react';
import { historyMode, recent, type HistoryMode } from './prefs';
import { toolById } from './registry';
import { addRun, buildRun, FILE_CAP, isEncryptedPdf, isSensitiveTool, liveBlob, purgeExpired, runBytes, without, type Run, type Store } from './history';

// ---------------------------------------------------------------- IndexedDB adapter

let dbp: Promise<IDBDatabase> | undefined;
const db = () => (dbp ??= new Promise<IDBDatabase>((res, rej) => {
  if (typeof indexedDB === 'undefined') return rej(new Error('IndexedDB is unavailable'));
  const r = indexedDB.open('inkgraft-history', 1);
  r.onupgradeneeded = () => { r.result.createObjectStore('runs', { keyPath: 'id' }); r.result.createObjectStore('blobs'); };
  r.onsuccess = () => res(r.result);
  r.onerror = () => rej(r.error);
  r.onblocked = () => rej(new Error('blocked'));
}));

/** One transaction; resolves with the request's result once it has committed, rejects with the real error (QuotaExceededError). */
async function tx<T = void>(mode: IDBTransactionMode, f: (runs: IDBObjectStore, blobs: IDBObjectStore) => IDBRequest<T> | void): Promise<T> {
  const t = (await db()).transaction(['runs', 'blobs'], mode);
  const req = f(t.objectStore('runs'), t.objectStore('blobs'));
  return new Promise<T>((res, rej) => { t.oncomplete = () => res(req?.result as T); t.onerror = t.onabort = () => rej(t.error); });
}

const idb: Store = {
  list: () => tx<Run[]>('readonly', (runs) => runs.getAll()),
  put: (run, blobs) => tx('readwrite', (runs, bs) => { runs.put(run); for (const [k, b] of Object.entries(blobs)) bs.put(b, `${run.id}/${k}`); }),
  remove: (id) => tx('readwrite', (runs, bs) => { runs.delete(id); bs.delete(IDBKeyRange.bound(`${id}/`, `${id}/￿`)); }),
  blob: (id, key) => tx<Blob | undefined>('readonly', (_r, bs) => bs.get(`${id}/${key}`)),
  clear: () => tx('readwrite', (runs, bs) => { runs.clear(); bs.clear(); }),
};

// ---------------------------------------------------------------- tiny signals

function signal<T>(initial: T) {
  let v = initial;
  const ls = new Set<() => void>();
  return { get: () => v, set(n: T) { v = n; ls.forEach((l) => l()); }, use: () => useSyncExternalStore((l) => { ls.add(l); return () => ls.delete(l); }, () => v) };
}
/** False when IndexedDB cannot be used (private windows, blocked storage): History stays off and says so. */
export const historyAvailable = signal(true);
/** Bumped after every save, so an open History page reloads. */
export const historyVersion = signal(0);

/** Purge what has expired (and learn whether storage works at all). Run at app start and whenever History opens. */
export async function loadHistory(): Promise<Run[]> {
  try { const runs = await purgeExpired(idb, Date.now()); historyAvailable.set(true); return runs; }
  catch { historyAvailable.set(false); return []; }
}
/** Purges at start and then hourly, so a tab left open does not keep expired files. Returns the cleanup. */
export const startHistory = () => {
  void loadHistory();
  const t = setInterval(() => { void loadHistory().then(() => historyVersion.set(historyVersion.get() + 1)); }, 36e5);
  return () => clearInterval(t);
};
export const deleteRun = (id: string) => idb.remove(id);
/** Deletes every saved run and forgets whatever this tab was about to save, and the recent tools. */
export const clearHistory = async () => {
  epoch++; clearTimeout(timer); timer = undefined; batch = undefined; session.files = [];
  pendingConsent.set(undefined); recent.set([]);
  await idb.clear();
  historyVersion.set(historyVersion.get() + 1);
};
export const getBlob = (id: string, key: string) => liveBlob(idb, id, key, Date.now());
export const storageUsed = async () => (await loadHistory()).reduce((n, r) => n + runBytes(r), 0);

// ---------------------------------------------------------------- central hooks

interface Batch { tool: string; inputs: File[]; outputs: { name: string; blob: Blob }[] }

const session: { path: string; files: File[] } = { path: '', files: [] };
/** Dropzone calls this with the files a tool just took. The next download of that tool is recorded with them. */
export function noteInputs(files: File[], multiple: boolean) {
  if (session.path !== location.pathname) { session.path = location.pathname; session.files = []; }
  session.files = multiple ? [...session.files, ...files.filter((f) => !session.files.includes(f))].slice(-30) : files.slice(0, 1);
}

/** FileChip and the other remove buttons call this: a file the person took out is never recorded, not even from a batch still waiting. */
export function noteRemoved(file: File) {
  session.files = without(session.files, file);
  if (batch) batch.inputs = without(batch.inputs, file);
  const p = pendingConsent.get();
  if (p) pendingConsent.set({ ...p, inputs: without(p.inputs, file) });
}

/** Bumped by clearHistory so a save already under way does not write after the clear. */
let epoch = 0;
let batch: Batch | undefined, timer: ReturnType<typeof setTimeout> | undefined;
/** The first run finished before the person chose: held in memory (not stored) until they do. */
export const pendingConsent = signal<Batch | undefined>(undefined);

/** download() calls this. Downloads of one tool within two seconds count as one run. */
export function recordDownload(data: Blob | Uint8Array, name: string, type: string) {
  const id = location.pathname.match(/^\/tools\/([a-z0-9-]+)\/?$/)?.[1];
  if (!id || !toolById(id) || isSensitiveTool(id) || historyMode.get() === 'off' || !historyAvailable.get()) return;
  if (batch && batch.tool !== id) flush();
  batch ??= { tool: id, inputs: session.path === location.pathname ? session.files.slice() : [], outputs: [] };
  batch.outputs.push({ name, blob: data instanceof Blob ? data : new Blob([data as BlobPart], { type }) });
  clearTimeout(timer);
  timer = setTimeout(flush, 2000);
}

function flush() {
  clearTimeout(timer);
  const b = batch; batch = undefined;
  if (!b) return;
  session.files = []; // the next run records only files chosen after this one
  if (historyMode.get() === 'on') void save(b);
  else if (historyMode.get() === 'ask') pendingConsent.set(b);
}

/** The person's answer to the one-time card. */
export function answerConsent(mode: Exclude<HistoryMode, 'ask'>) {
  historyMode.set(mode);
  const b = pendingConsent.get();
  pendingConsent.set(undefined);
  if (mode === 'on' && b) void save(b);
}

/** A PDF with an /Encrypt entry is password-protected: never kept. Only its head and tail are read. */
async function protectedPdf(b: Blob, name: string) {
  if (b.type !== 'application/pdf' && !/\.pdf$/i.test(name)) return false;
  const [head, tail] = await Promise.all([b.slice(0, 8192).arrayBuffer(), b.slice(Math.max(0, b.size - 8192)).arrayBuffer()]);
  const all = new Uint8Array(head.byteLength + tail.byteLength);
  all.set(new Uint8Array(head)); all.set(new Uint8Array(tail), head.byteLength);
  return isEncryptedPdf(all);
}

/** About 96 px wide JPEG of a PDF's first page or of an image; nothing for other types. */
async function thumbnail(b: Blob, name: string): Promise<Blob | undefined> {
  try {
    let canvas: HTMLCanvasElement | undefined;
    if (b.type.startsWith('image/')) {
      const bmp = await createImageBitmap(b);
      canvas = document.createElement('canvas');
      canvas.width = 96; canvas.height = Math.max(1, Math.round((96 * bmp.height) / bmp.width));
      canvas.getContext('2d')!.drawImage(bmp, 0, 0, canvas.width, canvas.height);
      bmp.close();
    } else if (b.type === 'application/pdf' || /\.pdf$/i.test(name)) {
      const { openPdf, renderPage } = await import('./pdf');
      const doc = await openPdf(new Uint8Array(await b.arrayBuffer()));
      try { canvas = await renderPage(doc, 1, { width: 96 }); } finally { void doc.loadingTask.destroy(); }
    }
    return canvas && await new Promise<Blob | null>((r) => canvas.toBlob(r, 'image/jpeg', 0.6)) || undefined;
  } catch { return undefined; }
}

async function save(b: Batch) {
  const started = epoch;
  try {
    if (historyMode.get() !== 'on') return; // switched off (here or in another tab) while this waited
    for (const f of [...b.inputs.map((i) => ({ blob: i as Blob, name: i.name })), ...b.outputs]) if (await protectedPdf(f.blob, f.name)) return;
    const t = toolById(b.tool)!;
    const inputs = await Promise.all(b.inputs.map(async (f) => ({ meta: { name: f.name, type: f.type, size: f.size, thumb: f.size <= FILE_CAP ? await thumbnail(f, f.name) : undefined }, blob: f as Blob })));
    const outputs = b.outputs.map((o) => ({ meta: { name: o.name, type: o.blob.type, size: o.blob.size }, blob: o.blob }));
    if (historyMode.get() !== 'on' || started !== epoch) return; // thumbnails take a while: look again just before writing
    const { run, blobs } = buildRun({ id: crypto.randomUUID(), ts: Date.now(), tool: t.id, title: t.name, inputs, outputs });
    if (await addRun(idb, run, blobs, Date.now())) historyVersion.set(historyVersion.get() + 1);
  } catch { /* history is a convenience: never break a download */ }
}

// ---------------------------------------------------------------- "Use again": files handed to the next tool page

const preload: { files?: File[]; tool?: string; at: number } = { at: 0 };
export function setPreload(tool: string, files: File[]) { preload.files = files; preload.tool = tool; preload.at = Date.now(); }
/** The tool page asks once for files waiting for it (they go to its first Dropzone). */
export function takePreload(): File[] | undefined {
  const here = location.pathname.match(/^\/tools\/([a-z0-9-]+)\/?$/)?.[1];
  const f = preload.files;
  if (!f || preload.tool !== here || Date.now() - preload.at > 15_000) return undefined;
  preload.files = undefined;
  return f;
}
