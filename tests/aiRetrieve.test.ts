import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildIndex, buildPrompt, chunkPages, extractCitations, highlight, hybridSearch, isOffTopic, search } from '../src/lib/aiRetrieve.ts';

const pages = [
  { page: 1, text: 'Quarterly report. Revenue grew by twelve percent compared with last year. The growth came mostly from subscriptions.' },
  { page: 2, text: 'Employees. We hired forty new engineers. Headcount in the sales team stayed flat during the period.' },
  { page: 3, text: 'Risks. Currency fluctuations could reduce revenue in European markets. Supply chain delays remain a concern for hardware.' },
  { page: 4, text: '' },
];

test('chunkPages keeps passages within a page and under the size limit', () => {
  const long = Array.from({ length: 30 }, (_, i) => `Sentence number ${i} fills some space here.`).join(' ');
  const passages = chunkPages([{ page: 5, text: long }, { page: 6, text: 'Short page text goes here.' }], 200);
  assert.ok(passages.filter((p) => p.page === 5).length > 3);
  assert.ok(passages.every((p) => p.text.length <= 200));
  assert.deepEqual(passages.map((p) => p.id), passages.map((_, i) => i));
  assert.equal(passages.filter((p) => p.page === 6).length, 1);
  assert.deepEqual(chunkPages([{ page: 1, text: '   ' }]), []);
});

test('BM25 ranks the passage that answers the question first, with its page', () => {
  const index = buildIndex(chunkPages(pages));
  const hits = search(index, 'How many engineers were hired?');
  assert.equal(hits[0].passage.page, 2);
  const risk = search(index, 'currency risk to revenue');
  assert.equal(risk[0].passage.page, 3);
});

test('BM25 matches inflections and returns nothing for unrelated queries', () => {
  const index = buildIndex(chunkPages(pages));
  assert.equal(search(index, 'subscription growth')[0].passage.page, 1);
  assert.deepEqual(search(index, 'zebra xylophone'), []);
  assert.deepEqual(search(index, 'the of and'), []); // only stop words
  assert.deepEqual(search(buildIndex([]), 'anything'), []);
});

test('BM25 prefers rarer terms and honours k', () => {
  const index = buildIndex(chunkPages(pages, 80));
  assert.ok(search(index, 'revenue', 1).length === 1);
  const rare = search(index, 'revenue currency');
  assert.equal(rare[0].passage.page, 3); // "currency" is rare, "revenue" is not
});

test('highlight marks query words by stem and rebuilds the original text', () => {
  const text = 'We hired forty new Engineers, then engineering grew.';
  const segs = highlight(text, 'engineer hired');
  assert.equal(segs.map((s) => s.text).join(''), text);
  assert.deepEqual(segs.filter((s) => s.hit).map((s) => s.text), ['hired', 'Engineers', 'engineering']);
  assert.deepEqual(highlight('', 'x'), []);
});

test('buildPrompt tags every passage with its page', () => {
  const hits = search(buildIndex(chunkPages(pages)), 'engineers');
  const prompt = buildPrompt('How many engineers?', hits);
  assert.match(prompt, /\[p\.2\] Employees/);
  assert.match(prompt, /Question: How many engineers\?/);
});

test('extractCitations reads [p.N] forms and ignores pages that were not supplied', () => {
  assert.deepEqual(extractCitations('Forty were hired [p.2]. Revenue grew [p. 1, p.3] and [page 9].', [1, 2, 3]), [2, 1, 3]);
  assert.deepEqual(extractCitations('No citations here, only [brackets] and 42.', [1, 2]), []);
});

test('search drops passages that only weakly match the best one', () => {
  const index = buildIndex(chunkPages(pages));
  const hits = search(index, 'engineers revenue');
  assert.equal(hits[0].passage.page, 2);
  assert.ok(hits.every((h) => h.score >= hits[0].score * 0.3));
  assert.equal(search(index, 'engineers revenue', 4, 0).length, 3); // every passage with a shared term
});

test('hybridSearch fuses BM25 with embedding similarity and finds passages sharing no words with the query', () => {
  const idx = buildIndex(chunkPages([
    { page: 1, text: 'Revenue grew twelve percent.' },
    { page: 2, text: 'வருவாய் பன்னிரண்டு சதவீதம் உயர்ந்தது.' },
    { page: 3, text: 'We hired forty engineers.' },
  ]));
  // stub unit vectors: the Tamil passage (id 1) is the semantic match of the English question
  const vecs = [[0, 1, 0], [1, 0, 0], [0, 0, 1]];
  const q = [1, 0, 0];
  assert.equal(search(idx, 'how much did income rise', 3).length, 0);
  assert.equal(hybridSearch(idx, 'how much did income rise', q, vecs, 2)[0].passage.page, 2);
  // a lexical hit and a semantic hit both survive; a far-off passage is cut by the similarity band
  const both = hybridSearch(idx, 'engineers', q, vecs, 4).map((h) => h.passage.page).sort();
  assert.deepEqual(both, [2, 3]);
});

test('isOffTopic needs no shared words and a low best similarity, and spares cross-script questions', () => {
  const idx = buildIndex(chunkPages([{ page: 1, text: 'Revenue grew twelve percent.' }]));
  const vecs = [[1, 0]];
  const near = [0.9, Math.sqrt(1 - 0.81)];
  const far = [0.8, 0.6];
  assert.equal(isOffTopic(idx, 'price per sqft', far, vecs), true);
  assert.equal(isOffTopic(idx, 'price per sqft', near, vecs), false);
  assert.equal(isOffTopic(idx, 'revenue price', far, vecs), false); // shares a word
  assert.equal(isOffTopic(idx, 'வருவாய் எவ்வளவு', far, vecs), false); // other script: scores run lower
});
