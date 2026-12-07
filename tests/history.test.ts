import { test } from 'node:test';
import assert from 'node:assert/strict';
import { addRun, buildRun, daysLeft, DAY, evictForRoom, FILE_CAP, isSensitiveTool, liveBlob, NEVER_COPY, purgeExpired, runBytes, safeName, TTL_MS, without, type BlobMap, type Run, type Store } from '../src/lib/history.ts';

function memory(quotaBytes = Infinity): Store & { runs: Map<string, Run>; blobs: Map<string, BlobMap> } {
  const runs = new Map<string, Run>(), blobs = new Map<string, BlobMap>();
  const used = () => [...runs.values()].reduce((n, r) => n + runBytes(r), 0);
  return {
    runs, blobs,
    list: async () => [...runs.values()],
    put: async (r, b) => { if (used() + runBytes(r) > quotaBytes) throw Object.assign(new Error('full'), { name: 'QuotaExceededError' }); runs.set(r.id, r); blobs.set(r.id, b); },
    remove: async (id) => { runs.delete(id); blobs.delete(id); },
    blob: async (id, k) => blobs.get(id)?.[k],
    clear: async () => { runs.clear(); blobs.clear(); },
  };
}
const file = (name: string, size: number) => ({ meta: { name, type: 'application/pdf', size }, blob: new Blob(['x']) });
const make = (id: string, ts: number, size = 10) => buildRun({ id, ts, tool: 'merge', title: 'Merge PDFs', inputs: [file('a.pdf', size)], outputs: [file('out.pdf', size)] });
const NOW = 1_000 * DAY;

test('entries older than 7 days are purged, their bytes with them', async () => {
  const s = memory();
  for (const [id, age] of [['old', 8 * DAY], ['edge', TTL_MS], ['new', DAY]] as const) { const { run, blobs } = make(id, NOW - age); await s.put(run, blobs); }
  const left = await purgeExpired(s, NOW);
  assert.deepEqual(left.map((r) => r.id), ['new']);
  assert.deepEqual([...s.blobs.keys()], ['new']);
});

test('the oldest runs are evicted first when the total cap is hit', async () => {
  const s = memory();
  for (const [id, age] of [['a', 3 * DAY], ['b', 2 * DAY], ['c', DAY]] as const) { const { run, blobs } = make(id, NOW - age, 10); await s.put(run, blobs); }
  await evictForRoom(s, 20, 50); // 60 used, 20 incoming, cap 50: two runs go
  assert.deepEqual([...s.runs.keys()], ['c']);
});

test('addRun saves, purges the expired and respects the cap', async () => {
  const s = memory();
  const old = make('old', NOW - 9 * DAY); await s.put(old.run, old.blobs);
  const a = make('a', NOW - DAY, 10); assert.equal(await addRun(s, a.run, a.blobs, NOW, 100), true);
  assert.deepEqual([...s.runs.keys()], ['a']);
  const big = make('big', NOW, 60); assert.equal(await addRun(s, big.run, big.blobs, NOW, 100), false);
});

test('a full disk evicts older runs and retries, then gives up quietly', async () => {
  const s = memory(50);
  const a = make('a', NOW - 2 * DAY, 10); await s.put(a.run, a.blobs);
  const b = make('b', NOW, 20);
  assert.equal(await addRun(s, b.run, b.blobs, NOW), true);
  assert.deepEqual([...s.runs.keys()], ['b']);
  const huge = make('huge', NOW, 30); // 60 > quota 50 even alone
  assert.equal(await addRun(s, huge.run, huge.blobs, NOW), false);
  assert.ok(!s.runs.has('huge'));
});

test('a file over the per-file cap is listed by name only', () => {
  const { run, blobs } = buildRun({ id: 'x', ts: NOW, tool: 'merge', title: 'Merge', inputs: [file('big.pdf', FILE_CAP + 1), file('ok.pdf', 5)], outputs: [] });
  assert.equal(run.inputs[0].kept, false);
  assert.equal(run.inputs[1].kept, true);
  assert.deepEqual(Object.keys(blobs), ['in1']);
  assert.equal(runBytes(run), 5);
});

test('sensitive tools are never recorded', () => {
  for (const id of ['encrypt', 'unlock', 'unlock-restrictions', 'redact', 'auto-redact', 'redaction-checker', 'privacy-scanner', 'scan-document', 'sign', 'p2p-share']) assert.ok(isSensitiveTool(id), id);
  assert.ok(!isSensitiveTool('merge') && !isSensitiveTool('fill-form'));
});

test('entry model: days left, safe stored names', () => {
  const { run } = make('r', NOW - 2 * DAY - 1000);
  assert.equal(daysLeft(run, NOW), 5);
  assert.equal(safeName('../../etc/pa<ss>wd.pdf'), '_.._etc_pa_ss_wd.pdf');
  assert.equal(safeName('...'), 'document');
  assert.equal(safeName('invoice\u202Efdp.exe'), 'invoicefdp.exe'); // right-to-left override cannot disguise an extension
  assert.equal(safeName('\u200Fa\u2066b\u2069.pdf'), 'ab.pdf');
  assert.equal(safeName('CON.pdf'), '_CON.pdf');
  assert.equal(safeName(' nul '), '_nul');
});

test('a removed file is dropped from the list of inputs waiting to be recorded', () => {
  const [a, b] = [{ n: 'a' }, { n: 'b' }];
  assert.deepEqual(without([a, b], a), [b]);
  assert.deepEqual(without([a], b), [a]);
});

test('a change to a preference made in another tab (storage event) applies here', async () => {
  const data = new Map<string, string>();
  Object.assign(globalThis, {
    window: new EventTarget(),
    localStorage: { getItem: (k: string) => data.get(k) ?? null, setItem: (k: string, v: string) => void data.set(k, v) },
    document: { documentElement: { dataset: {} }, querySelector: () => null },
  });
  const { historyMode } = await import('../src/lib/prefs.ts');
  assert.equal(historyMode.get(), 'ask');
  data.set('ig.history', '"off"');
  (globalThis as unknown as { window: EventTarget }).window.dispatchEvent(Object.assign(new Event('storage'), { key: 'ig.history' }));
  assert.equal(historyMode.get(), 'off');
  data.set('ig.history', '"on"');
  (globalThis as unknown as { window: EventTarget }).window.dispatchEvent(Object.assign(new Event('storage'), { key: 'ig.other' }));
  assert.equal(historyMode.get(), 'off');
});

test('a run past its 7 days is refused even before the purge has run', async () => {
  const s = memory();
  for (const [id, age] of [['old', TTL_MS + 1], ['new', DAY]] as const) { const { run, blobs } = make(id, NOW - age); await s.put(run, blobs); }
  assert.equal(await liveBlob(s, 'old', 'out0', NOW), undefined);
  assert.ok(await liveBlob(s, 'new', 'out0', NOW));
  assert.equal(await liveBlob(s, 'gone', 'out0', NOW), undefined);
});

test('stored bytes count the thumbnails too', () => {
  const { run } = buildRun({ id: 't', ts: NOW, tool: 'merge', title: 'Merge', inputs: [{ meta: { name: 'a.pdf', type: 'application/pdf', size: 10, thumb: new Blob(['12345']) }, blob: new Blob(['x']) }], outputs: [file('o.pdf', 7)] });
  assert.equal(runBytes(run), 22);
});

test('the privacy copy names every tool that is never kept', async () => {
  const { toolById } = await import('../src/lib/registry.ts');
  for (const id of ['encrypt', 'unlock', 'unlock-restrictions', 'redact', 'auto-redact', 'redaction-checker', 'privacy-scanner', 'scan-document', 'sign', 'p2p-share']) assert.ok(NEVER_COPY.includes(toolById(id)!.name), id);
});
