import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ocrBytes, ocrLanguages, suggestLanguages, tesseractCodes } from '../src/lib/ocrLangs.ts';

test('script detection suggests languages, adding English for non-Latin scripts', () => {
  assert.deepEqual(suggestLanguages('Tamil'), ['ta', 'en']);
  assert.deepEqual(suggestLanguages('Latin'), ['en']);
  assert.deepEqual(suggestLanguages('Han'), ['zh', 'en']);
  assert.deepEqual(suggestLanguages('Unknown'), ['en']);
});

test('language codes map to Tesseract names; only self-hosted languages are offered, with their sizes', () => {
  assert.deepEqual(tesseractCodes(['en', 'ta', 'zh', 'ht', 'xx']), ['eng', 'tam', 'chi_sim', 'hat']);
  const manifest = { eng: 100, tam: 40 };
  assert.deepEqual(ocrLanguages(manifest).map((l) => l.code), ['en', 'ta']);
  assert.equal(ocrBytes(manifest, ['en', 'ta', 'ht']), 140);
});
