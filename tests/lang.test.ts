import { test } from 'node:test';
import assert from 'node:assert/strict';
import { detectLanguage, fromLocale, language, LANGUAGES, searchLanguages, segments } from '../src/lib/lang.ts';

const CASES: [string, string][] = [
  ['This is the report that we wrote for the board.', 'en'],
  ['El informe que escribimos para la junta es muy largo.', 'es'],
  ['Le rapport que nous avons écrit pour le conseil est long.', 'fr'],
  ['Der Bericht ist nicht für den Vorstand und die Aktionäre.', 'de'],
  ['Il rapporto che abbiamo scritto per il consiglio non è lungo.', 'it'],
  ['Laporan yang kami tulis untuk dewan ini tidak panjang.', 'id'],
  ['Отчет, который мы написали для совета, очень длинный.', 'ru'],
  ['Звіт, який ми написали для ради, дуже довгий і це так.', 'uk'],
  ['இந்த அறிக்கை வாரியத்திற்காக எழுதப்பட்டது', 'ta'],
  ['यह रिपोर्ट बोर्ड के लिए लिखी गई है और यह लंबी है', 'hi'],
  ['हा अहवाल मंडळासाठी लिहिला आहे आणि तो मोठा आहे', 'mr'],
  ['هذا التقرير الذي كتبناه من أجل المجلس في السنة', 'ar'],
  ['این گزارش را برای هیئت مدیره نوشتیم و آن بلند است', 'fa'],
  ['یہ رپورٹ بورڈ کے لیے ہے اور یہ بہت لمبی ہے', 'ur'],
  ['דוח זה נכתב עבור הדירקטוריון', 'he'],
  ['ఈ నివేదిక బోర్డు కోసం రాయబడింది', 'te'],
  ['この報告書は取締役会のために書かれました', 'ja'],
  ['这份报告是为董事会写的', 'zh'],
  ['이 보고서는 이사회를 위해 작성되었습니다', 'ko'],
  ['รายงานนี้เขียนขึ้นสำหรับคณะกรรมการ', 'th'],
  ['Αυτή η έκθεση γράφτηκε για το συμβούλιο', 'el'],
  ['ከዚህ ዘገባ', 'am'],
];

test('detectLanguage picks the language across scripts and within shared scripts', () => {
  for (const [text, lang] of CASES) assert.equal(detectLanguage(text), lang, text);
});

test('detectLanguage leaves names, codes and numbers undecided', () => {
  assert.equal(detectLanguage('Contact: board@example.com'), 'und'); // "com" is not Catalan
  for (const t of ['Northwind', 'INV-2024-001', '12,500.00', '']) assert.equal(detectLanguage(t), 'und', t);
});

test('segments detects each script run of a mixed line on its own', () => {
  const s = segments('மொத்த விலை 9,500 and the price per sqft is high in Chennai');
  assert.deepEqual(s.map((x) => x.lang), ['ta', 'en']);
  assert.equal(s[0].script, 'Tamil');
  assert.equal(s.map((x) => x.text).join(''), 'மொத்த விலை 9,500 and the price per sqft is high in Chennai');
  assert.deepEqual(segments('Revenue அதிகரித்தது').map((x) => x.script), ['Latin', 'Tamil']);
});

test('language table: unique codes, codes for every translatable language, searchable by name, native name and accents', () => {
  assert.equal(new Set(LANGUAGES.map((l) => l.code)).size, LANGUAGES.length);
  assert.ok(LANGUAGES.filter((l) => l.m2m).length >= 90);
  assert.equal(language('ta')?.tesseract, 'tam');
  assert.equal(language('jv')?.whisper, 'jw');
  assert.equal(language('te')?.m2m, undefined);
  assert.equal(searchLanguages('tam')[0].code, 'ta');
  assert.equal(searchLanguages('தமி')[0].code, 'ta');
  assert.equal(searchLanguages('espanol')[0].code, 'es');
  assert.equal(searchLanguages('').length, LANGUAGES.length);
  assert.equal(fromLocale('pt-BR')?.code, 'pt');
  assert.equal(fromLocale('xx'), undefined);
});

test('replyPath routes by the model\'s direct languages and translator coverage', async () => {
  const { replyPath, replyInstruction } = await import('../src/lib/lang.ts');
  assert.equal(replyPath('doc', []), 'direct');
  assert.equal(replyPath('en', []), 'direct');
  assert.equal(replyPath('ta', ['ta']), 'direct');
  assert.equal(replyPath('ta', ['en', 'fr']), 'translate');
  assert.equal(replyPath('ta', []), 'translate');
  assert.equal(replyPath('te', []), 'direct'); // no translator for Telugu: best effort
  assert.equal(replyInstruction('en'), '');
  assert.match(replyInstruction('ta'), /Tamil/);
  assert.match(replyInstruction('doc'), /language the document/);
});
