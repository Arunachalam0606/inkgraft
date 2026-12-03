import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';

import { OPEN_FONTS, bestStyle, fontFileNames, metricCompatible, sameFamily } from '../src/lib/openFonts.ts';

test('every bundled font has its files in node_modules, is vendored, and ships an OFL/Apache licence file', () => {
  const vendor = readFileSync('scripts/vendor.mjs', 'utf8');
  for (const font of OPEN_FONTS) {
    assert.ok(vendor.includes(`'${font.slug}'`), `${font.slug} missing from scripts/vendor.mjs`);
    assert.ok(['OFL-1.1', 'Apache-2.0'].includes(font.licence));
    assert.ok(existsSync(`licenses/fonts/${font.family.replace(/\s/g, '')}-${font.licence}.txt`), `licence file for ${font.family}`);
    for (const style of font.styles) {
      for (const file of fontFileNames(font, style)) {
        assert.ok(existsSync(`node_modules/@fontsource/${font.slug}/files/${file}`), file);
      }
    }
  }
});

test('metric-compatible and same-family lookups', () => {
  assert.equal(metricCompatible('ABCDEF+ArialMT')?.family, 'Arimo');
  assert.equal(metricCompatible('Helvetica-Bold')?.family, 'Arimo');
  assert.equal(metricCompatible('TimesNewRomanPS-BoldMT')?.family, 'Tinos');
  assert.equal(metricCompatible('CourierNewPSMT')?.family, 'Cousine');
  assert.equal(metricCompatible('QWERTY+Calibri-Bold')?.family, 'Carlito');
  assert.equal(metricCompatible('Cambria')?.family, 'Caladea');
  assert.equal(metricCompatible('Georgia'), undefined);
  assert.equal(sameFamily('ABCDEF+OpenSans-Semibold')?.family, 'Open Sans');
  assert.equal(sameFamily('Roboto-Regular')?.family, 'Roboto');
  assert.equal(sameFamily('RobotoMono-Regular'), undefined);
  const fira = OPEN_FONTS.find((f) => f.slug === 'fira-mono')!;
  assert.equal(bestStyle(fira, false, true), 'regular', 'falls back when a family has no italic');
});
