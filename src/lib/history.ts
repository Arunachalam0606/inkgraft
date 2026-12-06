// History of runs (inputs and outputs), kept on this device for 7 days. Pure logic over a Store adapter, so it is
// testable without a browser; the IndexedDB adapter and the hooks live in historyRuntime.ts.

export const DAY = 864e5;
export const TTL_MS = 7 * DAY;
export const TOTAL_CAP = 300 * 1024 * 1024;
export const FILE_CAP = 100 * 1024 * 1024;

/** `kept` is false for a file over the per-file cap: only its name and size are recorded. */
export interface FileMeta { name: string; type: string; size: number; kept: boolean; thumb?: Blob }
export interface Run { id: string; ts: number; tool: string; title: string; inputs: FileMeta[]; outputs: FileMeta[] }
export type BlobMap = Record<string, Blob>;

export interface Store {
  list(): Promise<Run[]>;
  put(run: Run, blobs: BlobMap): Promise<void>;
  /** Removes the run and every blob of it. */
  remove(id: string): Promise<void>;
  blob(id: string, key: string): Promise<Blob | undefined>;
  clear(): Promise<void>;
}

/** The privacy copy, one source for the consent card, Settings and the History page. */
export const KEPT_COPY = 'Files you open and the results stay in this browser so you can use them again without uploading. They are never sent anywhere. Anyone using this browser can open them.';
export const EXPIRY_COPY = 'They are deleted 7 days after use, the next time inkgraft is opened in this browser at the latest.';
export const NEVER_COPY = 'Never kept: password-protected PDFs, and anything from Protect PDF, Remove Password, Unlock PDF, Redact PDF, Auto-Redact PII, Redaction Checker, Privacy Risk Scanner, Scan Document, Sign PDF and P2P File Share. Results of Fill PDF Form are kept.';

export const blobKey = (side: 'in' | 'out', i: number) => `${side}${i}`;

/** Tools whose files are secrets by nature: never recorded. Keep NEVER_COPY in step with this list. */
const SENSITIVE = new Set(['encrypt', 'unlock', 'unlock-restrictions', 'redact', 'auto-redact', 'redaction-checker', 'privacy-scanner', 'scan-document', 'sign', 'p2p-share']);
export const isSensitiveTool = (id: string) => SENSITIVE.has(id);

/** A PDF that carries an /Encrypt entry in its trailer (at the end, or near the start when linearized). */
export function isEncryptedPdf(bytes: Uint8Array) {
  const latin = (a: Uint8Array) => new TextDecoder('latin1').decode(a);
  return latin(bytes.subarray(Math.max(0, bytes.length - 8192))).includes('/Encrypt') || latin(bytes.subarray(0, 8192)).includes('/Encrypt');
}

/** A file name that cannot escape a folder or carry control characters, for stored names shown or downloaded. */
export const safeName = (name: string) => (name.replace(/[\\/\u0000-\u001f\u007f:*?"<>|]/g, '_').replace(/^\.+/, '').trim().slice(0, 120)) || 'file';

/** The list without one entry (a file the person removed before it was recorded). */
export const without = <T,>(list: T[], x: T) => list.filter((y) => y !== x);

export const expired = (r: Run, now: number) => now - r.ts >= TTL_MS;
export const daysLeft = (r: Run, now: number) => Math.max(0, Math.ceil((r.ts + TTL_MS - now) / DAY));
export const runBytes = (r: Run) => [...r.inputs, ...r.outputs].reduce((n, f) => n + (f.kept ? f.size + (f.thumb?.size ?? 0) : 0), 0);

/** Build a run: files over the per-file cap lose their bytes and thumbnail but stay listed by name. */
export function buildRun(init: { id: string; ts: number; tool: string; title: string; inputs: { meta: Omit<FileMeta, 'kept'>; blob: Blob }[]; outputs: { meta: Omit<FileMeta, 'kept'>; blob: Blob }[] }) {
  const blobs: BlobMap = {};
  const side = (s: 'in' | 'out', list: typeof init.inputs): FileMeta[] => list.map(({ meta, blob }, i) => {
    const kept = meta.size <= FILE_CAP;
    if (kept) blobs[blobKey(s, i)] = blob;
    return { ...meta, name: safeName(meta.name), kept, thumb: kept ? meta.thumb : undefined };
  });
  const run: Run = { id: init.id, ts: init.ts, tool: init.tool, title: init.title, inputs: side('in', init.inputs), outputs: side('out', init.outputs) };
  return { run, blobs };
}

/** Delete runs older than 7 days (and their bytes). Returns the runs that remain, newest first. */
export async function purgeExpired(store: Store, now: number) {
  const all = await store.list();
  for (const r of all) if (expired(r, now)) await store.remove(r.id);
  return all.filter((r) => !expired(r, now)).sort((a, b) => b.ts - a.ts);
}

/** A stored file, unless its run has expired (the hourly purge may not have run yet) or is gone. */
export async function liveBlob(store: Store, id: string, key: string, now: number) {
  const run = (await store.list()).find((r) => r.id === id);
  return run && !expired(run, now) ? store.blob(id, key) : undefined;
}

/** Evict the oldest runs until `incoming` more bytes fit under the cap. */
export async function evictForRoom(store: Store, incoming: number, cap = TOTAL_CAP) {
  const live = (await store.list()).sort((a, b) => a.ts - b.ts);
  let total = live.reduce((n, r) => n + runBytes(r), 0);
  for (const r of live) {
    if (total + incoming <= cap) break;
    await store.remove(r.id);
    total -= runBytes(r);
  }
}

/** Save a run: purge, make room, write. A full disk evicts older runs and retries; failure leaves nothing half-written. Returns whether it was saved. */
export async function addRun(store: Store, run: Run, blobs: BlobMap, now: number, cap = TOTAL_CAP) {
  try {
    await purgeExpired(store, now);
    const size = runBytes(run);
    if (size > cap) return false;
    await evictForRoom(store, size, cap);
    for (let attempt = 0; ; attempt++) {
      try { await store.put(run, blobs); return true; }
      catch (e) {
        await store.remove(run.id).catch(() => undefined);
        const oldest = (await store.list()).sort((a, b) => a.ts - b.ts)[0];
        if (attempt >= 3 || !oldest || (e as Error).name !== 'QuotaExceededError') return false;
        await store.remove(oldest.id);
      }
    }
  } catch { return false; }
}
