import { test } from 'node:test';
import assert from 'node:assert/strict';
import { dominantLang, MAX_PIECE, planUnits, translateAnswer, translatePages, type Translator } from '../src/lib/translate.ts';

const TA = 'இந்த அறிக்கை வாரியத்திற்காக எழுதப்பட்டது.';
const EN = 'The report was written for the board.';

test('planUnits translates only sentences not already in the target and keeps numbers, URLs and codes', () => {
  const units = planUnits([TA, EN, '9,500', 'https://example.com/a', 'INV-2024-001', 'ఈ నివేదిక బోర్డు కోసం రాయబడింది.'].join('\n\n'), 'en');
  const by = (t: string) => units.find((u) => u.text.includes(t))!;
  assert.deepEqual([by('இந்த').translate, by('இந்த').lang], [true, 'ta']);
  assert.equal(by('The report').why, 'target');
  assert.equal(by('9,500').why, 'no-letters');
  assert.equal(by('https').translate, false);
  assert.equal(by('INV-2024').translate, false);
  assert.equal(by('ఈ').why, 'unsupported'); // Telugu has no translation model
});

test('a mixed Tamil and English sentence is judged by its dominant language', () => {
  assert.equal(dominantLang('மொத்த விலை மிகவும் அதிகம் per sqft'), 'ta');
  assert.equal(dominantLang('The price per sqft அதிகம்'), 'en');
  assert.equal(dominantLang('12,500'), 'und');
});

test('translatePages calls the translator per sentence with its source language, in order, and rebuilds the pages', async () => {
  const calls: [string[], string, string][] = [];
  const tr: Translator = async (texts, from, to) => { calls.push([texts, from, to]); return texts.map((t) => `<${from}>${t.length}`); };
  const progress: number[] = [];
  const r = await translatePages([{ page: 1, text: `${TA} ${EN}` }, { page: 2, text: 'ఈ నివేదిక బోర్డు కోసం రాయబడింది.' }], 'en', tr, { onProgress: (d, t) => progress.push(d / t) });
  assert.equal(calls.length, 1);
  assert.deepEqual([calls[0][1], calls[0][2]], ['ta', 'en']);
  assert.equal(r.pages[0].text, `<ta>${TA.length} ${EN}`);
  assert.equal(r.pages[1].text, 'ఈ నివేదిక బోర్డు కోసం రాయబడింది.');
  assert.deepEqual(r.unsupported, { te: 1 });
  assert.deepEqual([r.translated, r.kept], [1, 2]);
  assert.deepEqual(progress, [1]);
});

test('long sentences are cut into pieces under MAX_PIECE and can be stopped', async () => {
  const long = `${'வணக்கம் உலகம் '.repeat(120)}முடிந்தது.`;
  const seen: number[] = [];
  const tr: Translator = async (texts) => { seen.push(...texts.map((t) => t.length)); return texts; };
  await translatePages([{ page: 1, text: long }], 'en', tr);
  assert.ok(seen.length > 2 && seen.every((n) => n <= MAX_PIECE));
  await assert.rejects(translatePages([{ page: 1, text: TA }], 'en', tr, { aborted: () => true }), /Stopped/);
});

test('translateAnswer keeps citations and bullet markers out of the translator', async () => {
  const seen: string[] = [];
  const tr: Translator = async (texts) => { seen.push(...texts); return texts.map((t) => t.toUpperCase()); };
  const out = await translateAnswer('Revenue rose 12% [p.2]. Costs fell (p. 3).\n- Risk of currency swings [p.4]\n\n42', 'en', 'ta', tr);
  assert.equal(out, 'REVENUE ROSE 12%. [p.2] COSTS FELL. (p. 3)\n- RISK OF CURRENCY SWINGS [p.4]\n\n42');
  assert.ok(seen.every((t) => !/p\./.test(t)));
});
