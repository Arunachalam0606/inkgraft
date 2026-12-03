import { test } from 'node:test';
import assert from 'node:assert/strict';
import { checkOutput, getLanguageModel, getSummarizer, summarizeWithSession, summarizerAvailability, type AiHost, type SummarizerSession } from '../src/lib/aiBrowser.ts';

test('nothing is detected when the APIs are absent (Node, Firefox, Safari)', async () => {
  assert.equal(getSummarizer({}), undefined);
  assert.equal(getLanguageModel({}), undefined);
  assert.equal(getSummarizer(), undefined); // real globalThis in Node
  assert.equal(await summarizerAvailability(undefined), 'unavailable');
});

test('detects the standard Summarizer and Prompt APIs', () => {
  const host = {
    Summarizer: { availability: async () => 'available', create: async () => ({ summarize: async () => '', destroy() {} }) },
    LanguageModel: { availability: async () => 'downloadable', create: async () => ({ prompt: async () => '', destroy() {} }) },
  } as AiHost;
  assert.equal(getSummarizer(host), host.Summarizer);
  assert.equal(getLanguageModel(host), host.LanguageModel);
});

test('adapts the legacy ai.summarizer shape', async () => {
  for (const [legacy, expected] of [['readily', 'available'], ['after-download', 'downloadable'], ['no', 'unavailable']] as const) {
    const api = getSummarizer({ ai: { summarizer: { capabilities: async () => ({ available: legacy }), create: async () => ({ summarize: async () => '', destroy() {} }) } } });
    assert.ok(api);
    assert.equal(await api.availability(), expected);
  }
});

test('availability errors degrade to unavailable', async () => {
  assert.equal(await summarizerAvailability({ availability: async () => { throw new Error('boom'); }, create: async () => { throw new Error('x'); } }), 'unavailable');
});

test('summarizeWithSession maps then reduces when text exceeds the quota', async () => {
  const calls: number[] = [];
  const session: SummarizerSession = { inputQuota: 700, destroy() {}, summarize: async (t) => { calls.push(t.length); return `S(${t.length})`; } };
  const text = Array.from({ length: 400 }, (_, i) => `Sentence ${i} about a thing.`).join(' ');
  const out = await summarizeWithSession(session, text);
  assert.ok(calls.length > 2, 'map pass plus a reduce pass');
  assert.ok(calls.every((n) => n <= 2100), 'no call exceeds the quota-derived limit');
  assert.match(out, /^S\(\d+\)$/);
  const short = await summarizeWithSession({ ...session, summarize: async (t) => t.toUpperCase() }, 'Hello there.');
  assert.equal(short, 'HELLO THERE.');
});

test('placeholder output from a model-less Chromium is rejected, not shown as a summary', async () => {
  assert.throws(() => checkOutput('Model not available in Chromium'), /no model/);
  assert.throws(() => checkOutput('On-device model is not available in Chromium, this API is just echoing back the input:\nabc'), /no model/);
  assert.throws(() => checkOutput('   '), /no model/);
  assert.equal(checkOutput('A real summary.'), 'A real summary.');
  const stub: SummarizerSession = { destroy() {}, summarize: async () => 'Model not available in Chromium' };
  await assert.rejects(summarizeWithSession(stub, 'Some text to summarise. More text here.'), /no model/);
});
