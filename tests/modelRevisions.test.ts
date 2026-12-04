import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { MODEL_REVISIONS, revisionOf } from '../src/lib/modelRevisions.ts';

test('every Hub repo named in the source has a pinned 40-hex revision', () => {
  const src = ['src/lib/llm.ts', 'src/lib/localAi.ts', 'src/tools/AudioToPdf.tsx'].map((f) => readFileSync(f, 'utf8')).join('\n');
  const repos = [...src.matchAll(/'((?:Xenova|onnx-community)\/[\w.-]+)'/g)].map((m) => m[1]);
  for (const r of repos) assert.match(revisionOf(r), /^[0-9a-f]{40}$/, r);
  assert.deepEqual([...new Set(repos)].sort(), Object.keys(MODEL_REVISIONS).sort());
});

test('an unpinned repo is refused', () => assert.throws(() => revisionOf('evil/model'), /pinned/));
