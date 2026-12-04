import { test } from 'node:test';
import assert from 'node:assert/strict';
import { BUDGET, bulletItems, CHAT_MODELS, chatMessages, chunkChars, estimateTokens, formatMb, mapReduceSummary, pickDtype, summaryMessages, type Msg } from '../src/lib/llm.ts';
import { extractCitations, type Hit } from '../src/lib/aiRetrieve.ts';

const hit = (page: number, text: string, id = page): Hit => ({ passage: { id, page, text }, score: 1 });

test('model catalogue and dtype choice', () => {
  assert.equal(pickDtype(CHAT_MODELS.standard, true), 'q4f16');
  assert.equal(pickDtype(CHAT_MODELS.standard, false), 'q4');
  assert.equal(pickDtype(CHAT_MODELS.lite, true), 'q4'); // Qwen2.5 has no usable q4f16
  assert.ok(CHAT_MODELS.lite.weights.q4.mb < CHAT_MODELS.standard.weights.q4.mb);
  for (const m of Object.values(CHAT_MODELS)) assert.match(m.repo, /^onnx-community\//);
  assert.equal(formatMb(491), '491 MB');
  assert.equal(formatMb(1230), '1.2 GB');
});

test('estimateTokens errs high and grows with text', () => {
  assert.equal(estimateTokens(''), 0);
  assert.ok(estimateTokens('a'.repeat(350)) >= 100);
  assert.ok(chunkChars() > 8000 && chunkChars() < 3.5 * BUDGET.input);
});

test('summaryMessages asks for the requested shape', () => {
  const [sys, user] = summaryMessages('Body text.', { length: 'short', bullets: true });
  assert.equal(sys.role, 'system');
  assert.match(user.content, /3 bullet points/);
  assert.match(user.content, /Body text\./);
  assert.match(summaryMessages('x', { length: 'long', bullets: false })[1].content, /paragraphs/);
});

test('mapReduceSummary: short text is one call, long text maps every chunk within budget then reduces', async () => {
  const calls: { msgs: Msg[]; max: number }[] = [];
  const gen = async (msgs: Msg[], max: number) => { calls.push({ msgs, max }); return calls.length === 1 && msgs[1].content.includes('part') ? '- note' : '- final'; };
  assert.equal(await mapReduceSummary('One short sentence here.', gen, { length: 'medium', bullets: false }), '- final');
  assert.equal(calls.length, 1);
  assert.equal(calls[0].max, BUDGET.summaryOut.medium);

  calls.length = 0;
  const long = Array.from({ length: 400 }, (_, i) => `Sentence ${i} talks about the quarterly revenue numbers in detail.`).join(' ');
  const steps: number[] = [];
  let finals = 0;
  const out = await mapReduceSummary(long, gen, { length: 'short', bullets: true, budgetTokens: 1000, onStep: (i) => steps.push(i), onFinal: () => finals++ });
  assert.equal(finals, 1);
  assert.equal(out, '- final');
  const maps = calls.filter((c) => /part \d+ of \d+/.test(c.msgs[1].content));
  assert.ok(maps.length >= 3, `expected several map calls, got ${maps.length}`);
  assert.deepEqual(steps, maps.map((_, i) => i));
  for (const c of calls) assert.ok(estimateTokens(c.msgs.map((m) => m.content).join('')) <= 1000 + 200, 'prompt over budget');
  assert.equal(calls.at(-1)!.max, BUDGET.summaryOut.short);
});

test('mapReduceSummary stops when aborted', async () => {
  const long = 'Word salad sentence number one goes on. '.repeat(2000);
  await assert.rejects(mapReduceSummary(long, async () => 'x', { length: 'short', bullets: false, aborted: () => true }), /Stopped/);
});

test('bulletItems strips markers', () => {
  assert.deepEqual(bulletItems('- one\n* two\n\n3. three\n• **four**: done'), ['one', 'two', 'three', 'four: done']);
});

test('chatMessages keeps the newest history that fits and always the question with passages', () => {
  const hits = [hit(2, 'Revenue grew twelve percent.'), hit(5, 'Costs fell.')];
  const history = Array.from({ length: 30 }, (_, i) => ({ question: `Question ${i} ${'pad '.repeat(40)}`, answer: `Answer ${i} ${'pad '.repeat(80)}` }));
  const msgs = chatMessages(history, 'How did revenue change?', hits, 1200);
  assert.equal(msgs[0].role, 'system');
  const last = msgs.at(-1)!;
  assert.equal(last.role, 'user');
  assert.match(last.content, /\[p\.2\] Revenue grew/);
  assert.match(last.content, /How did revenue change\?/);
  const kept = msgs.slice(1, -1);
  assert.ok(kept.length > 0 && kept.length < 60 && kept.length % 2 === 0);
  assert.match(kept.at(-1)!.content, /^Answer 29/); // newest kept
  assert.equal(kept[0].role, 'user');
  assert.ok(estimateTokens(msgs.map((m) => m.content).join('')) <= 1200);
  assert.equal(chatMessages([], 'q', hits).length, 2);
});

test('citations in a generated answer map to supplied pages only', () => {
  assert.deepEqual(extractCitations('Revenue grew [p.2]; costs fell [p. 5, p.9].', [2, 5]), [2, 5]);
  assert.deepEqual(extractCitations('Revenue grew 12% (p.3). Risks (page 1) remain (see 2024).', [1, 3]), [3, 1]);
});
