import { test } from 'node:test';
import assert from 'node:assert/strict';
import { MAX_BOARD_CHARS, MAX_P2P_BYTES, parseBoardMsg, transferProblem } from '../src/lib/p2pGuard.ts';

test('transferProblem rejects bad, oversized and overrunning transfers', () => {
  assert.equal(transferProblem(100, 100), undefined);
  assert.ok(transferProblem(NaN, 0));
  assert.ok(transferProblem(-1, 0));
  assert.ok(transferProblem(MAX_P2P_BYTES + 1, 0));
  assert.ok(transferProblem(10, 11));
});

test('parseBoardMsg accepts known shapes only', () => {
  assert.equal(parseBoardMsg('{nope'), undefined);
  assert.equal(parseBoardMsg('null'), undefined);
  assert.equal(parseBoardMsg('{"kind":"evil"}'), undefined);
  assert.equal(parseBoardMsg('{"kind":"snapshot","strokes":5}'), undefined);
  assert.equal(parseBoardMsg('{"kind":"undo"}'), undefined);
  assert.equal(parseBoardMsg('x'.repeat(MAX_BOARD_CHARS + 1)), undefined);
  assert.equal(parseBoardMsg('{"kind":"clear"}')?.kind, 'clear');
  assert.equal(parseBoardMsg('{"kind":"snapshot","strokes":[]}')?.kind, 'snapshot');
});
