import { test } from 'node:test';
import assert from 'node:assert/strict';
import { MAX_BOARD_CHARS, MAX_P2P_BYTES, MAX_STROKES, parseBoardMsg, transferProblem } from '../src/lib/p2pGuard.ts';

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

const good = { id: 'a1', tool: 'pen', color: '#18181b', size: 4, points: [{ x: 1, y: 2 }, { x: 3, y: 4 }] };
const stroke = (over: Record<string, unknown>) => JSON.stringify({ kind: 'stroke', stroke: { ...good, ...over } });

test('parseBoardMsg accepts a valid stroke and snapshot', () => {
  assert.equal(parseBoardMsg(JSON.stringify({ kind: 'stroke', stroke: good }))?.kind, 'stroke');
  assert.equal(parseBoardMsg(JSON.stringify({ kind: 'snapshot', strokes: [good, { ...good, id: 'b', tool: 'rect' }] }))?.kind, 'snapshot');
});

test('parseBoardMsg rejects a stroke with any bad field', () => {
  for (const bad of [
    { id: 5 }, { id: '' }, { id: 'x'.repeat(65) },
    { tool: 'laser' }, { tool: 7 },
    { color: 'red' }, { color: 'url(javascript:1)' }, { color: '#12' }, { color: 3 },
    { size: 'big' }, { size: 0 }, { size: -1 }, { size: 1e9 }, { size: null },
    { points: 'x' }, { points: [{ x: 1 }] }, { points: [{ x: 'a', y: 1 }] }, { points: [null] }, { points: [{ x: 1e12, y: 0 }] },
    { points: Array.from({ length: 5001 }, () => ({ x: 0, y: 0 })) },
  ]) assert.equal(parseBoardMsg(stroke(bad)), undefined, JSON.stringify(bad).slice(0, 60));
  assert.equal(parseBoardMsg('{"kind":"stroke","stroke":{}}'), undefined);
});

test('parseBoardMsg rejects the whole snapshot when one stroke is bad or there are too many', () => {
  assert.equal(parseBoardMsg(JSON.stringify({ kind: 'snapshot', strokes: [good, { ...good, tool: 'x' }] })), undefined);
  assert.equal(parseBoardMsg(JSON.stringify({ kind: 'snapshot', strokes: Array.from({ length: MAX_STROKES + 1 }, () => good) })), undefined);
});
