// Language table and per-segment detection. Nothing here is specific to one language: the script decides first, then
// stop-word counts pick between languages that share a script. Mixed-script text is split into runs (see script.ts).
// Pure TS, no DOM.
import { dominantScript, scriptRuns, type Script } from './script.ts';

export interface Language {
  /** Our id: ISO 639-1 where one exists, else ISO 639-3. */
  code: string;
  name: string;
  native: string;
  script: Script;
  /** Whisper language code, when Whisper supports it. */
  whisper?: string;
  /** Tesseract traineddata name, when one exists. */
  tesseract?: string;
  /** M2M-100 (MIT) translation code, when the translation model covers it. */
  m2m?: string;
}

// code | name | native | script | whisper | tesseract | m2m ('-' = none; '=' = same as code)
const ROWS = `
af|Afrikaans|Afrikaans|Latin|=|afr|=
am|Amharic|አማርኛ|Ethiopic|=|amh|=
ar|Arabic|العربية|Arabic|=|ara|=
as|Assamese|অসমীয়া|Bengali|=|asm|-
ast|Asturian|Asturianu|Latin|-|-|=
az|Azerbaijani|Azərbaycan|Latin|=|aze|=
ba|Bashkir|Башҡорт|Cyrillic|=|-|=
be|Belarusian|Беларуская|Cyrillic|=|bel|=
bg|Bulgarian|Български|Cyrillic|=|bul|=
bn|Bengali|বাংলা|Bengali|=|ben|=
bo|Tibetan|བོད་སྐད་|Tibetan|=|bod|-
br|Breton|Brezhoneg|Latin|=|bre|=
bs|Bosnian|Bosanski|Latin|=|bos|=
ca|Catalan|Català|Latin|=|cat|=
ceb|Cebuano|Cebuano|Latin|-|-|=
cs|Czech|Čeština|Latin|=|ces|=
cy|Welsh|Cymraeg|Latin|=|cym|=
da|Danish|Dansk|Latin|=|dan|=
de|German|Deutsch|Latin|=|deu|=
el|Greek|Ελληνικά|Greek|=|ell|=
en|English|English|Latin|=|eng|=
es|Spanish|Español|Latin|=|spa|=
et|Estonian|Eesti|Latin|=|est|=
eu|Basque|Euskara|Latin|=|eus|-
fa|Persian|فارسی|Arabic|=|fas|=
ff|Fulah|Fulfulde|Latin|-|-|=
fi|Finnish|Suomi|Latin|=|fin|=
fo|Faroese|Føroyskt|Latin|=|-|-
fr|French|Français|Latin|=|fra|=
fy|Western Frisian|Frysk|Latin|-|-|=
ga|Irish|Gaeilge|Latin|-|gle|=
gd|Scottish Gaelic|Gàidhlig|Latin|-|gla|=
gl|Galician|Galego|Latin|=|glg|=
gu|Gujarati|ગુજરાતી|Gujarati|=|guj|=
ha|Hausa|Hausa|Latin|=|-|=
haw|Hawaiian|ʻŌlelo Hawaiʻi|Latin|=|-|-
he|Hebrew|עברית|Hebrew|=|heb|=
hi|Hindi|हिन्दी|Devanagari|=|hin|=
hr|Croatian|Hrvatski|Latin|=|hrv|=
ht|Haitian Creole|Kreyòl ayisyen|Latin|=|hat|=
hu|Hungarian|Magyar|Latin|=|hun|=
hy|Armenian|Հայերեն|Armenian|=|hye|=
id|Indonesian|Bahasa Indonesia|Latin|=|ind|=
ig|Igbo|Igbo|Latin|-|-|=
ilo|Iloko|Ilokano|Latin|-|-|=
is|Icelandic|Íslenska|Latin|=|isl|=
it|Italian|Italiano|Latin|=|ita|=
ja|Japanese|日本語|Han|=|jpn|=
jv|Javanese|Basa Jawa|Latin|jw|jav|=
ka|Georgian|ქართული|Georgian|=|kat|=
kk|Kazakh|Қазақша|Cyrillic|=|kaz|=
km|Khmer|ខ្មែរ|Khmer|=|khm|=
kn|Kannada|ಕನ್ನಡ|Kannada|=|kan|=
ko|Korean|한국어|Hangul|=|kor|=
la|Latin|Latina|Latin|=|lat|-
lb|Luxembourgish|Lëtzebuergesch|Latin|=|ltz|=
lg|Ganda|Luganda|Latin|-|-|=
ln|Lingala|Lingála|Latin|=|-|=
lo|Lao|ລາວ|Lao|=|lao|=
lt|Lithuanian|Lietuvių|Latin|=|lit|=
lv|Latvian|Latviešu|Latin|=|lav|=
mg|Malagasy|Malagasy|Latin|=|-|=
mi|Maori|Te Reo Māori|Latin|=|mri|-
mk|Macedonian|Македонски|Cyrillic|=|mkd|=
ml|Malayalam|മലയാളം|Malayalam|=|mal|=
mn|Mongolian|Монгол|Cyrillic|=|mon|=
mr|Marathi|मराठी|Devanagari|=|mar|=
ms|Malay|Bahasa Melayu|Latin|=|msa|=
mt|Maltese|Malti|Latin|=|mlt|-
my|Burmese|မြန်မာ|Myanmar|=|mya|=
ne|Nepali|नेपाली|Devanagari|=|nep|=
nl|Dutch|Nederlands|Latin|=|nld|=
nn|Norwegian Nynorsk|Nynorsk|Latin|=|-|-
no|Norwegian|Norsk|Latin|=|nor|=
ns|Northern Sotho|Sepedi|Latin|-|-|=
oc|Occitan|Occitan|Latin|=|oci|=
or|Odia|ଓଡ଼ିଆ|Oriya|-|ori|=
pa|Punjabi|ਪੰਜਾਬੀ|Gurmukhi|=|pan|=
pl|Polish|Polski|Latin|=|pol|=
ps|Pashto|پښتو|Arabic|=|pus|=
pt|Portuguese|Português|Latin|=|por|=
ro|Romanian|Română|Latin|=|ron|=
ru|Russian|Русский|Cyrillic|=|rus|=
sa|Sanskrit|संस्कृतम्|Devanagari|=|san|-
sd|Sindhi|سنڌي|Arabic|=|snd|=
si|Sinhala|සිංහල|Sinhala|=|sin|=
sk|Slovak|Slovenčina|Latin|=|slk|=
sl|Slovenian|Slovenščina|Latin|=|slv|=
sn|Shona|chiShona|Latin|=|-|-
so|Somali|Soomaali|Latin|=|-|=
sq|Albanian|Shqip|Latin|=|sqi|=
sr|Serbian|Српски|Cyrillic|=|srp|=
ss|Swati|SiSwati|Latin|-|-|=
su|Sundanese|Basa Sunda|Latin|=|sun|=
sv|Swedish|Svenska|Latin|=|swe|=
sw|Swahili|Kiswahili|Latin|=|swa|=
ta|Tamil|தமிழ்|Tamil|=|tam|=
te|Telugu|తెలుగు|Telugu|=|tel|-
tg|Tajik|Тоҷикӣ|Cyrillic|=|tgk|-
th|Thai|ไทย|Thai|=|tha|=
tk|Turkmen|Türkmen|Latin|=|-|-
tl|Tagalog|Tagalog|Latin|=|fil|=
tn|Tswana|Setswana|Latin|-|-|=
tr|Turkish|Türkçe|Latin|=|tur|=
tt|Tatar|Татар|Cyrillic|=|tat|-
uk|Ukrainian|Українська|Cyrillic|=|ukr|=
ur|Urdu|اردو|Arabic|=|urd|=
uz|Uzbek|Oʻzbek|Latin|=|uzb|=
vi|Vietnamese|Tiếng Việt|Latin|=|vie|=
wo|Wolof|Wolof|Latin|-|-|=
xh|Xhosa|isiXhosa|Latin|-|-|=
yi|Yiddish|ייִדיש|Hebrew|=|yid|=
yo|Yoruba|Yorùbá|Latin|=|-|=
zh|Chinese|中文|Han|=|chi_sim|=
zu|Zulu|isiZulu|Latin|-|-|=
`;

const opt = (v: string, code: string) => (v === '-' ? undefined : v === '=' ? code : v);

export const LANGUAGES: Language[] = ROWS.trim().split('\n').map((row) => {
  const [code, name, native, script, whisper, tesseract, m2m] = row.split('|');
  return { code, name, native, script: script as Script, whisper: opt(whisper, code), tesseract: opt(tesseract, code), m2m: opt(m2m, code) };
});

const BY_CODE = new Map(LANGUAGES.map((l) => [l.code, l]));
export const language = (code: string) => BY_CODE.get(code);
/** The language of a BCP-47 tag such as "ta-IN" or "pt-BR"; undefined when we don't know it. */
export const fromLocale = (tag: string) => BY_CODE.get(tag.toLowerCase().split(/[-_]/)[0]);

const fold = (s: string) => s.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();
/** Case- and accent-insensitive search over code, English name and native name. Prefix matches first. */
export function searchLanguages(q: string, list: Language[] = LANGUAGES): Language[] {
  const n = fold(q.trim());
  if (!n) return list;
  const rank = (l: Language) => {
    const hay = [l.code, fold(l.name), fold(l.native)];
    return hay.some((h) => h.startsWith(n)) ? 0 : hay.some((h) => h.includes(n)) ? 1 : 2;
  };
  return list.filter((l) => rank(l) < 2).sort((a, b) => rank(a) - rank(b));
}

// Scripts used by a single language in our table: the script alone decides.
const SOLE = new Map<string, string>();
{
  const scripts = new Map<string, string[]>();
  for (const l of LANGUAGES) scripts.set(l.script, [...(scripts.get(l.script) ?? []), l.code]);
  for (const [s, codes] of scripts) if (codes.length === 1) SOLE.set(s, codes[0]);
  SOLE.set('Hiragana', 'ja'); SOLE.set('Katakana', 'ja'); SOLE.set('Bengali', 'bn'); SOLE.set('Hebrew', 'he');
}

const W = (s: string) => new Set(s.split(' '));
// Frequent function words per language. Enough to separate languages sharing a script; not a general classifier.
const STOP: Record<string, ReadonlySet<string>> = {
  en: W('the of and to in is that for it with as was on are this be by at from or have not an which but you they'),
  es: W('el la de que y en los las del se por un una con para es no al lo como más pero su sus este'),
  fr: W('le la les des et en un une du que est pour qui dans pas sur au avec ce il plus par sont nous vous'),
  de: W('der die das und ist nicht ein eine zu den von mit sich auf für dem im auch es als an werden aus'),
  it: W('il lo la le di che e un una per in con non del della sono si da più come anche questo gli'),
  pt: W('o a os as de que e do da em um uma para com não se por mais como mas dos das foi são ao'),
  nl: W('de het een en van in is dat op te zijn voor met niet aan er maar om ook als bij door naar'),
  id: W('yang dan di ini itu dengan untuk dari dalam tidak akan pada juga ke atau adalah oleh sebagai'),
  ms: W('yang dan di ini itu dengan untuk dari dalam tidak akan pada juga ke atau ialah oleh sebagai kepada'),
  sv: W('och att det som en är på av för med den till inte har om ett de var jag men från'),
  da: W('og at det som en er på af for med den til ikke har om et de var jeg men fra'),
  no: W('og at det som en er på av for med den til ikke har om et de var jeg men fra å'),
  fi: W('ja on ei että se oli hän mutta kun tai niin kuin olla ovat joka myös'),
  pl: W('i w nie na to się z do że jest jak ale po co tak za od przez dla'),
  cs: W('a je se na že to v s z do o jako ale po tak pro by už'),
  tr: W('ve bir bu da de için ile ama çok daha gibi olarak ne var'),
  ro: W('și în de la cu un o că este pe nu să se mai din pentru care sau'),
  vi: W('và của là có không được trong cho một những các này với để'),
  hu: W('a az és hogy nem is egy meg de van volt ez már csak'),
  ca: W('el la de que i en els les del es per un una amb per no al com més'),
  sw: W('na ya wa kwa ni katika la za kuwa hii cha lakini au pia'),
  tl: W('ang ng sa na at ay mga ito para hindi may si ni kung'),
  ru: W('и в не на что я с он как это по но из к у за от так же все его для'),
  uk: W('і в не на що я з він як це по але із до у за від так же все його для та'),
  bg: W('и в не на че аз с той как това по но от към за така же всичко е са'),
  sr: W('и у не на да је се са као то по али из за од тако све су'),
  mk: W('и во не на дека јас се со тој како тоа по но од за така сите е'),
  be: W('і ў не на што я з ён як гэта па але да за ад так усё яго для'),
  mn: W('нь болон байна энэ юм бол нь аа тэр гэж ба'),
  kk: W('және бір бұл мен ол үшін де да емес деп болады'),
  ar: W('في من على إلى أن هذا هذه التي الذي ما عن مع كان لا أو كل'),
  fa: W('و در به از که این را با است برای آن یک هم یا شد'),
  ur: W('اور کے کی کا میں ہے سے کو پر یہ ہیں نے بھی'),
  ps: W('او د په کې دا چې له ته هم نه یو'),
  sd: W('۽ جي ۾ آهي تي کي هڪ اهو سان'),
  hi: W('के में है की का और से को पर यह एक हैं था नहीं भी'),
  mr: W('चे आहे आणि या की ते मध्ये ला हे एक नाही'),
  ne: W('को र छ मा हो यो गर्न लाई पनि एक'),
};
// Letters that rule out or point to a language inside a shared script.
const HINT: [RegExp, string][] = [
  [/[їєґі]/u, 'uk'], [/ў/u, 'be'], [/[ыэъё]/u, 'ru'], [/[өү]/u, 'mn'], [/[ңғқәө]/u, 'kk'],
  [/[پچژگ]/u, 'fa'], [/[ٹڈڑےں]/u, 'ur'], [/[ñ¿¡]/u, 'es'], [/[ãõ]/u, 'pt'], [/[ğış]/u, 'tr'], [/[ăț]/u, 'ro'],
  [/[ąęłńśźż]/u, 'pl'], [/[ěřů]/u, 'cs'], [/[ơư]/u, 'vi'], [/[åø]/u, 'no'], [/ß/u, 'de'], [/ő/u, 'hu'],
];

const words = (text: string) => text.toLowerCase().replace(/\S+@\S+|\S*:\/\/\S+|www\.\S+/g, ' ').match(/[\p{L}\p{M}]+/gu) ?? [];

/**
 * Language of a short segment, or 'und' when it can't be told (a name, a code, a few letters). Script first; scripts with
 * one language answer immediately; shared scripts (Latin, Cyrillic, Arabic, Devanagari) are decided by stop words.
 */
export function detectLanguage(text: string): string {
  const script = dominantScript(text);
  if (script === 'Common') return 'und';
  if (script === 'Han') return /[\p{Script=Hiragana}\p{Script=Katakana}]/u.test(text) ? 'ja' : 'zh';
  const sole = SOLE.get(script);
  if (sole) return sole;
  // English first: it wins ties, since a few words ("per", "in", "a") are stop words of several languages.
  const candidates = LANGUAGES.filter((l) => l.script === script).map((l) => l.code).sort((a, b) => +(b === 'en') - +(a === 'en'));
  const ws = words(text);
  const score = new Map<string, number>();
  for (const c of candidates) {
    const set = STOP[c];
    if (set) score.set(c, ws.reduce((n, w) => n + (set.has(w) ? 1 : 0), 0));
  }
  for (const [re, c] of HINT) if (candidates.includes(c) && re.test(text.toLowerCase())) score.set(c, (score.get(c) ?? 0) + 2);
  let best = '', n = 0;
  for (const [c, s] of score) if (s > n) { best = c; n = s; }
  if (best) return best;
  // Bengali script is shared with Assamese; Cyrillic/Arabic text with no stop-word hit is better left undecided.
  return script === 'Latin' || script === 'Cyrillic' || script === 'Arabic' || script === 'Devanagari' ? 'und' : candidates[0] ?? 'und';
}

export interface LangSegment { text: string; lang: string; script: Script | 'Common' }

/** Per-run detection for mixed text: each script run gets its own language; neighbours that agree are merged. */
export function segments(text: string): LangSegment[] {
  const out: LangSegment[] = [];
  for (const r of scriptRuns(text)) {
    const lang = detectLanguage(r.text);
    const last = out[out.length - 1];
    if (last && last.lang === lang && last.script === r.script) last.text += r.text;
    else out.push({ text: r.text, lang, script: r.script });
  }
  return out;
}

/** Reply-language preference: 'doc' = same as the document (default), or a language code. */
export type ReplyLang = 'doc' | string;

/**
 * How an answer in `lang` is produced. 'direct': the chat model writes it in that language. 'translate': the model
 * answers in English and the translation model converts it. A model's `direct` list holds the languages it writes well;
 * English and "same as the document" are always direct, and so is any language the translator doesn't cover.
 */
export function replyPath(lang: ReplyLang, direct: readonly string[]): 'direct' | 'translate' {
  if (lang === 'doc' || lang === 'en' || direct.includes(lang) || !language(lang)?.m2m) return 'direct';
  return 'translate';
}

/** System-prompt sentence that fixes the reply language of a direct answer; empty for English. */
export function replyInstruction(lang: ReplyLang): string {
  if (lang === 'doc') return ' Reply in the language the document is written in.';
  return lang === 'en' ? '' : ` Reply in ${language(lang)?.name ?? lang}.`;
}
