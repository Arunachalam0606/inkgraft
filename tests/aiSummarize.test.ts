import { test } from 'node:test';
import assert from 'node:assert/strict';
import { chunkText, pickIndices, splitSentences, summarizeExtractive, targetCount, tokenize } from '../src/lib/aiSummarize.ts';

test('splitSentences keeps abbreviations, initials and decimals together', () => {
  const s = splitSentences('Dr. Smith measured 3.5 mm of growth, e.g. in June. J. R. Tolkien wrote it! Did it work? Yes it did.');
  assert.deepEqual(s, ['Dr. Smith measured 3.5 mm of growth, e.g. in June.', 'J. R. Tolkien wrote it!', 'Did it work?', 'Yes it did.']);
});

test('splitSentences joins hard line wraps, de-hyphenates, and isolates headings', () => {
  const s = splitSentences('Introduction\nThe quick brown fox jumps over the\nlazy dog. It was an extra-\nordinary day.\n\nSecond paragraph starts here.');
  assert.deepEqual(s, ['Introduction', 'The quick brown fox jumps over the lazy dog.', 'It was an extraordinary day.', 'Second paragraph starts here.']);
});

test('tokenize drops stop words and stems plurals', () => {
  assert.deepEqual(tokenize('The cats are running in the gardens'), ['cat', 'runn', 'garden']);
});

test('targetCount scales with document size inside the length bounds', () => {
  assert.equal(targetCount(2, 'long'), 2);
  assert.equal(targetCount(20, 'short'), 3);
  assert.equal(targetCount(20, 'medium'), 5);
  assert.equal(targetCount(1000, 'short'), 4);
  assert.equal(targetCount(1000, 'long'), 16);
});

const doc = [
  'Solar panels convert sunlight into electricity using photovoltaic cells.',
  'Photovoltaic cells are made of silicon, and silicon panels dominate the solar market.',
  'The cost of solar electricity has fallen sharply as photovoltaic manufacturing scaled up.',
  'Governments subsidise solar panels to speed up the move from fossil fuels to clean electricity.',
  'My neighbour owns a brown dog called Biscuit that barks at the postman.',
  'Biscuit also likes to chew on old shoes in the garden.',
  'Batteries store solar electricity so that homes can use it after sunset.',
  'Silicon photovoltaic panels typically last twenty five years before output declines.',
].join(' ');

test('summarizeExtractive picks on-topic sentences in original order', () => {
  const r = summarizeExtractive(doc, 'short');
  assert.ok(r.sentences.length >= 3 && r.sentences.length <= 4);
  assert.ok(!r.sentences.some((s) => s.includes('Biscuit')), 'off-topic dog sentences should lose');
  const idx = r.sentences.map((s) => doc.indexOf(s));
  assert.deepEqual([...idx].sort((a, b) => a - b), idx);
  assert.equal(r.chunks, 1);
});

test('longer length yields more sentences', () => {
  const body = Array.from({ length: 60 }, (_, i) => `Topic ${i % 6} sentence number ${i} talks about subject${i % 6} and thing${i % 3} in detail.`).join(' ');
  const s = summarizeExtractive(body, 'short').sentences.length;
  const m = summarizeExtractive(body, 'medium').sentences.length;
  const l = summarizeExtractive(body, 'long').sentences.length;
  assert.ok(s < m && m < l, `${s} < ${m} < ${l}`);
});

test('pickIndices skips near-duplicate sentences', () => {
  const s = ['Solar panels make clean electricity.', 'Solar panels make clean electricity.', 'Wind turbines spin in coastal regions.', 'Hydro dams hold back river water.'];
  const idx = pickIndices(s, 3);
  assert.equal(idx.length, 3);
  assert.ok(!(idx.includes(0) && idx.includes(1)));
});

test('large documents are summarised by map-reduce chunks', () => {
  const body = Array.from({ length: 700 }, (_, i) => `Section ${Math.floor(i / 50)} sentence ${i} discusses theme${i % 11} with keyword${i % 17} and detail${i}.`).join(' ');
  const r = summarizeExtractive(body, 'medium');
  assert.ok(r.chunks > 1);
  assert.equal(r.totalSentences, 700);
  assert.ok(r.sentences.length >= 5 && r.sentences.length <= 8);
});

test('chunkText respects the size limit, even for one huge sentence', () => {
  const text = Array.from({ length: 40 }, (_, i) => `This is sentence number ${i} of the test.`).join(' ');
  const chunks = chunkText(text, 200);
  assert.ok(chunks.length > 1 && chunks.every((c) => c.length <= 200));
  assert.equal(chunks.join(' '), text);
  const huge = chunkText('x'.repeat(1050), 500);
  assert.deepEqual(huge.map((c) => c.length), [500, 500, 50]);
});
