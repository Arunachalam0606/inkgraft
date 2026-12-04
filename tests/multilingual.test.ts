import { test } from 'node:test';
import assert from 'node:assert/strict';
import { dominantScript, scriptOf, scriptRuns } from '../src/lib/script.ts';
import { foldUnits, splitSentences, tokenize } from '../src/lib/aiSummarize.ts';
import { buildIndex, chunkPages, editDistance, isGeneralQuestion, search, selectContext } from '../src/lib/aiRetrieve.ts';

test('scriptOf covers many scripts', () => {
  const table: [string, string][] = [['a', 'Latin'], ['é', 'Latin'], ['ж', 'Cyrillic'], ['λ', 'Greek'], ['ש', 'Hebrew'], ['ب', 'Arabic'], ['क', 'Devanagari'], ['ক', 'Bengali'], ['த', 'Tamil'], ['ు', 'Telugu'], ['ಕ', 'Kannada'], ['മ', 'Malayalam'], ['ગ', 'Gujarati'], ['ਪ', 'Gurmukhi'], ['ଓ', 'Oriya'], ['ස', 'Sinhala'], ['ก', 'Thai'], ['中', 'Han'], ['か', 'Hiragana'], ['カ', 'Katakana'], ['한', 'Hangul'], ['ა', 'Georgian'], ['ሀ', 'Ethiopic'], ['5', 'Common'], [' ', 'Common'], ['₹', 'Common']];
  for (const [ch, s] of table) assert.equal(scriptOf(ch), s, ch);
});

test('scriptRuns: a mixed Tamil + English line keeps numbers and spaces with their run', () => {
  const runs = scriptRuns('Price: ரூ. 9,500 per சதுர அடி (approx)');
  assert.deepEqual(runs.map((r) => [r.script, r.text]), [['Latin', 'Price: '], ['Tamil', 'ரூ. 9,500 '], ['Latin', 'per '], ['Tamil', 'சதுர அடி ('], ['Latin', 'approx)']]);
  assert.equal(runs.map((r) => r.text).join(''), 'Price: ரூ. 9,500 per சதுர அடி (approx)');
  assert.deepEqual(scriptRuns('42 ')[0], { script: 'Common', text: '42 ', start: 0 });
});

test('scriptRuns: a page with three scripts, and Japanese kana+kanji as one CJK run', () => {
  const runs = scriptRuns('Report 2025 — रिपोर्ट — تقرير');
  assert.deepEqual(runs.map((r) => r.script), ['Latin', 'Devanagari', 'Arabic']);
  assert.deepEqual(scriptRuns('東京へ行く').map((r) => r.script), ['Han']);
  assert.equal(dominantScript('The சதுர அடி விலை is high'), 'Tamil');
});

test('tokenize keeps combining marks (Tamil, Hindi) and splits at script boundaries', () => {
  assert.deepEqual(tokenize('சதுர அடி விலை'), ['சதுர', 'அடி', 'விலை']);
  assert.deepEqual(tokenize('मूल्य प्रति वर्ग फुट'), ['मूल्य', 'प्रति', 'वर्ग', 'फुट']);
  assert.deepEqual(tokenize('iPhoneகள்'), ['iphone', 'கள்']);
  assert.deepEqual(tokenize('السعر للمتر'), ['السعر', 'للمتر']);
  assert.deepEqual(tokenize('価格です'), ['価格', '格で', 'です']);
});

test('tokenize: numbers keep decimals, lose thousands separators', () => {
  assert.deepEqual(tokenize('1,200 sq ft at 12.5% and ₹9,500'), ['1200', 'sqft', '12.5', 'percent', 'inr', '9500']);
  assert.deepEqual(tokenize('Rs. 1,14,00,000'), ['inr', '11400000']);
});

test('unit folding: every way of writing square feet becomes sqft', () => {
  for (const s of ['sqft', 'sq ft', 'sq. ft.', 'Sq.Ft', 'square feet', 'square foot', 'sft', 'SFT', 'ft²', 'sq.ft.']) assert.deepEqual(tokenize(s), ['sqft'], s);
  for (const s of ['sq m', 'sq. mtr', 'square metres', 'm²', 'sqm']) assert.deepEqual(tokenize(s), ['sqm'], s);
  assert.equal(foldUnits('2 lakhs, 1.5 cr.').replace(/\s+/g, ' ').trim(), '2 lakh , 1.5 crore');
  assert.deepEqual(tokenize('soft'), ['soft']); // no false positive inside words
});

test('sentence splitting works in caseless scripts and with danda / CJK stops', () => {
  assert.equal(splitSentences('சென்னையில் வீடு உள்ளது. விலை அதிகம்.').length, 2);
  assert.equal(splitSentences('यह घर है। कीमत ज़्यादा है।').length, 2);
  assert.equal(splitSentences('これは家です。値段は高いです。').length, 2);
});

const property = [
  { page: 1, text: 'Lake View Residences. A 2 BHK apartment in Anna Nagar, Chennai, with a carpet area of 1,200 Sq.Ft. Possession in March 2026.' },
  { page: 2, text: 'Pricing. Rate: Rs. 9,500 per sq. ft. Total cost Rs. 1.14 Cr including parking. Booking amount 5%.' },
];

test('BM25 finds "price per sqft" across abbreviations', () => {
  const index = buildIndex(chunkPages(property));
  assert.equal(search(index, 'whats the price per sqft?')[0].passage.page, 2);
  assert.equal(search(index, 'how many square feet is it')[0].passage.page, 1);
  assert.equal(search(index, 'carpet area in sft')[0].passage.page, 1);
});

test('fuzzy matching: typos and word-form prefixes still hit', () => {
  assert.equal(editDistance('posession', 'possession'), 1);
  assert.equal(editDistance('apple', 'orange'), 2);
  const index = buildIndex(chunkPages(property));
  assert.equal(search(index, 'posession date')[0].passage.page, 1);
  assert.equal(search(index, 'residence')[0].passage.page, 1);
  assert.deepEqual(search(index, 'zebra'), []);
});

test('isGeneralQuestion', () => {
  for (const q of ['whats this document about?', 'What is this about', 'Summarize it', 'give me an overview', 'key points please', 'tl;dr', 'what does this pdf say', 'explain this document', '?']) assert.ok(isGeneralQuestion(q), q);
  for (const q of ['whats the price per sqft?', 'when is possession', 'who is the builder']) assert.ok(!isGeneralQuestion(q), q);
});

test('selectContext: short docs are given whole, long ones search or summarize', () => {
  const short = buildIndex(chunkPages(property));
  const c = selectContext(short, 'whats this document about?', [], 8000);
  assert.equal(c.mode, 'whole');
  assert.deepEqual(c.hits.map((h) => h.passage.page), [1, 2]);
  assert.equal(selectContext(short, 'zebra?', [], 8000).mode, 'whole'); // never refuse a short document
  const long = buildIndex(chunkPages(Array.from({ length: 30 }, (_, i) => ({ page: i + 1, text: `Section ${i}. ${'Filler text about the project. '.repeat(20)}` })).concat(property.map((p) => ({ ...p, page: p.page + 30 })))));
  const hits = search(long, 'price per sqft');
  assert.equal(selectContext(long, 'price per sqft', hits, 8000).mode, 'search');
  assert.equal(selectContext(long, 'what is this document about?', hits, 8000).mode, 'summary');
  assert.equal(selectContext(long, 'zebra', [], 8000).mode, 'summary');
});
