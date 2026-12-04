// OCR language choices: which Tesseract traineddata files are self-hosted, how to map our language codes and the script
// Tesseract's orientation/script detection reports onto them. Pure TS apart from fetching the manifest.
import { LANGUAGES, language } from './lang.ts';

/** Tesseract OSD script names -> our language codes to suggest (first is the default). */
const OSD_SCRIPTS: Record<string, string[]> = {
  Latin: ['en'], Cyrillic: ['ru'], Greek: ['el'], Arabic: ['ar'], Hebrew: ['he'], Devanagari: ['hi'], Bengali: ['bn'], Tamil: ['ta'],
  Telugu: ['te'], Kannada: ['kn'], Malayalam: ['ml'], Gujarati: ['gu'], Gurmukhi: ['pa'], Oriya: ['or'], Sinhala: ['si'], Thai: ['th'],
  Lao: ['lo'], Khmer: ['km'], Myanmar: ['my'], Armenian: ['hy'], Georgian: ['ka'], Ethiopic: ['am'],
  Han: ['zh'], HanS: ['zh'], HanT: ['zh'], Japanese: ['ja'], Korean: ['ko'], Hangul: ['ko'], Fraktur: ['de'],
};

/** Languages to pre-select after script detection. English is added for non-Latin scripts (mixed documents are normal). */
export function suggestLanguages(osdScript: string): string[] {
  const langs = OSD_SCRIPTS[osdScript] ?? ['en'];
  return langs[0] === 'en' ? langs : [...langs, 'en'];
}

/** Tesseract names of our language codes; codes without traineddata are dropped. */
export const tesseractCodes = (codes: string[]) => codes.map((c) => language(c)?.tesseract).filter((c): c is string => !!c);

/** Self-hosted traineddata: Tesseract code -> gzip size in bytes (written by scripts/vendor.mjs). */
export type OcrManifest = Record<string, number>;
export async function loadOcrManifest(): Promise<OcrManifest> {
  return (await fetch('/vendor/tesseract/lang/manifest.json')).json();
}

/** Languages that can be OCR'd here: they have traineddata in the manifest. Sorted by English name. */
export const ocrLanguages = (m: OcrManifest) => LANGUAGES.filter((l) => l.tesseract && m[l.tesseract]);

/** Download size in bytes of reading a document with `codes` (our language codes). */
export const ocrBytes = (m: OcrManifest, codes: string[]) => tesseractCodes(codes).reduce((n, t) => n + (m[t] ?? 0), 0);
