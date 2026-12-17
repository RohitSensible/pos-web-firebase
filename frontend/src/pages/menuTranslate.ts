// AI Menu Upload: built-in English ↔ Marathi translation of menu names. Pure code in this project:
// no dependency, no network, no service, nothing stored. A dictionary of common menu words, and for
// an English word not in it a phonetic spelling in Devanagari (Marathi menus mostly spell English
// dish names as they sound: "Veg Manchow Soup" → "व्हेज मंचाऊ सूप"). Marathi → English uses the
// dictionary only, so a Marathi word outside it is never guessed. Every translation is shown to the
// user as "Auto-translated – verify" (or "Spelled by sound – check").

// One line per word: English spellings (the first is used for Marathi → English) = Marathi spellings
// (the first is used for English → Marathi). A Marathi spelling that is also listed earlier keeps
// its first English meaning.
const WORDS = `
veg|vegetarian=व्हेज
vegetable|vegetables=व्हेजिटेबल
non|nonveg=नॉन
special|spl=स्पेशल
soup|soups=सूप
starter=स्टार्टर
starters=स्टार्टर्स
main=मेन
course=कोर्स
tomato|tamato=टोमॅटो
manchow|manchaow=मंचाऊ
manchurian|manchurain|manchurion=मंचुरियन
hot=हॉट
sour=सॉर
sweet=स्वीट
clear=क्लिअर
lemon=लेमन
coriander=कोरिअँडर
corn=कॉर्न
cream=क्रीम
crispy|crispi=क्रिस्पी
chilli|chilly|chili=चिली
dry=ड्राय
gravy=ग्रेव्ही
fry=फ्राय
fried=फ्राईड
fries=फ्राईज
french=फ्रेंच
rice=राईस
noodles|noodle=नूडल्स
hakka=हक्का
schezwan|szechuan|shezwan|sezwan=शेजवान
singapore|singapuri=सिंगापूर
triple=ट्रिपल
american=अमेरिकन
paneer|panner|panir=पनीर
butter=बटर
masala|masaala=मसाला
tikka=टिक्का
malai=मलाई|मलई
kadai|kadhai|karahi=कढाई
kolhapuri=कोल्हापुरी
malvani=मालवणी
handi=हंडी
mutter|matar|mattar=मटर
palak=पालक
kofta=कोफ्ता
makhani=मखनी
makhanwala=मखनवाला
shahi=शाही
korma|kurma=कोरमा
pasanda=पसंदा
mix|mixed=मिक्स
jeera|jira=जीरा
dal|daal=दाल|डाळ
tadka|tadaka=तडका
plain=प्लेन|साधा
steam|steamed=स्टीम
biryani|biriyani=बिर्याणी|बिर्याणी
pulao|pulav=पुलाव
roti=रोटी
tandoori=तंदूरी|तंदुरी
tandoor=तंदूर
naan|nan=नान
kulcha=कुलचा
paratha|parotha=पराठा
garlic=गार्लिक
chapati|chapatti=चपाती
bhakri=भाकरी
chicken=चिकन
mutton=मटण
fish=फिश
egg|eggs=एग|अंडा|अंडे
prawns=प्रॉन्स
prawn=प्रॉन
crab=क्रॅब
lollipop=लॉलीपॉप
kabab|kebab=कबाब
seekh=सीख
reshmi=रेशमी
hariyali=हरियाली
afghani|afgani=अफगाणी
lasooni|lahsuni=लसूणी
achari=अचारी
tangdi=टंगडी
leg=लेग
piece|pieces=पीस
wings=विंग्स
boneless=बोनलेस
bone=बोन
with=विथ
without=विदाउट
salad=सलाड
green=ग्रीन
raita=रायता
papad=पापड
roast|roasted=रोस्ट
curd=दही
dahi=दही
lassi=लस्सी
salted=सॉल्टेड
buttermilk|chaas|chaach=ताक
tea|chai=चहा
coffee=कॉफी
cold=कोल्ड
ice=आईस
icecream=आईस्क्रीम
juice=ज्यूस
fresh=फ्रेश
lime=लाइम
soda=सोडा
water=वॉटर|पाणी
mineral=मिनरल
milk=मिल्क|दूध
milkshake=मिल्कशेक
shake=शेक
mango=मँगो
chocolate=चॉकलेट
vanilla=व्हॅनिला
strawberry=स्ट्रॉबेरी
pineapple=पाइनॅपल
orange=ऑरेंज
apple=ॲपल
banana=बनाना
mocktail|mocktails=मॉकटेल
mojito=मोहितो
blue=ब्लू
desserts=डेझर्ट्स
dessert=डेझर्ट
gulab=गुलाब
jamun=जामुन
rasmalai=रसमलाई
kheer=खीर
halwa=हलवा
gajar=गाजर
sizzler=सिझलर
brownie=ब्राउनी
pastry=पेस्ट्री
cake=केक
pizza=पिझ्झा
burger=बर्गर
sandwich=सँडविच
grilled=ग्रिल्ड
grill=ग्रिल
toast=टोस्ट
cheese=चीज
pasta=पास्ता
white=व्हाइट
red=रेड
sauce=सॉस
pav|pao=पाव
bhaji=भाजी
misal|missal=मिसळ
vada|wada=वडा
batata=बटाटा
poha=पोहे
upma=उपमा
idli|idly=इडली
dosa|dosai=डोसा
uttapam|uttappam|utappa=उत्तप्पा
sambar|sambhar=सांबार
medu=मेदू
mysore=म्हैसूर
rava|rawa=रवा
onion=ओनियन|कांदा
potato|patato=पोटॅटो
aloo|alu=आलू
gobi|gobhi=गोबी|कोबी
mushroom=मशरूम
baby=बेबी
capsicum=कॅप्सिकम
spring=स्प्रिंग
roll=रोल
rolls=रोल्स
momos|momo=मोमोज
thali=थाळी
combo=कॉम्बो
meal|meals=मील
mini=मिनी
full=फुल
half=हाफ
plate=प्लेट
jain=जैन
bread|breads=ब्रेड
beverages=बेव्हरेजेस
drinks=ड्रिंक्स
chinese=चायनीज
indian=इंडियन
punjabi=पंजाबी
south=साउथ
north=नॉर्थ
kaju|cashew=काजू|काजु
curry=करी
kadhi=कढी
pithla=पिठलं
zunka=झुणका
bharit=भरीत
baingan|baigan|brinjal=बैंगन|बैगन
vangi=वांगी
bhindi|bhendi|okra=भेंडी|भिंडी
methi=मेथी
chana|channa=चणा|चना
chole=छोले
rajma=राजमा
sev=शेव
usal=उसळ
thalipeeth=थालीपीठ
puri|poori=पुरी
hyderabadi=हैदराबादी
dum=दम
family=फॅमिली
pack=पॅक
sabji|sabzi=सब्जी
khichdi|khichadi=खिचडी
kanda=कांदा
honey=हनी
ginger=जिंजर
pepper=पेपर
black=ब्लॅक
golden=गोल्डन
tawa=तवा
keema|kheema=खीमा
salt=सॉल्ट
mirchi=मिरची
hara=हरा
bhara=भरा
pakoda|pakora=पकोडा
majestic=मॅजेस्टिक
cutlet=कटलेट
bhuna=भुना
banglori|bangalori=बंगलोरी
lollypop=लॉलीपॉप
soyabean|soyabin|soya=सोयाबिन
greenpeas|greenpeace=ग्रीनपीस
peas=पीस
chutney|chatni=चटणी
besan=बेसन
matki=मटकी
maharani=महाराणी
spicy=स्पायसी
crunchy=क्रंची
spinach=पालक
and=अँड|आणि
of=ऑफ
`;

// Words written together in English and in Marathi.
const PHRASES = `
ice cream=आईस्क्रीम
green peas=ग्रीनपीस
`;

type Table = Map<string, string>;
const parse = (text: string) => text.trim().split('\n').map(line => line.split('=') as [string, string]).map(([english, marathi]) => [english.split('|'), marathi.split('|')] as const);

// Marathi spellings vary (ई/इ, ू/ु, nukta, chandrabindu, joiners): a key that ignores them.
const marathiKey = (word: string) => word.normalize('NFC').replace(/\u200c|\u200d|\u093c/g, '').replace(/\u0908/g, '\u0907').replace(/\u0940/g, '\u093f')
  .replace(/\u090a/g, '\u0909').replace(/\u0942/g, '\u0941').replace(/\u0901/g, '\u0902').replace(/\u0972/g, '\u090d');

const TO_MARATHI: Table = new Map();
const TO_ENGLISH: Table = new Map();
for (const [english, marathi] of [...parse(PHRASES), ...parse(WORDS)]) {
  for (const word of english) if (!TO_MARATHI.has(word)) TO_MARATHI.set(word, marathi[0]!);
  for (const word of marathi) if (!TO_ENGLISH.has(marathiKey(word))) TO_ENGLISH.set(marathiKey(word), english[0]!);
}
const ENGLISH_PHRASES = parse(PHRASES).flatMap(([english]) => english).sort((a, b) => b.length - a.length);

export interface MenuTranslation {
  text: string;
  // Every word came from the dictionary (no phonetic spelling).
  fromDictionary: boolean;
}

// ---- English → Marathi ----
// Phonetic spelling of an English word in Devanagari, for words not in the dictionary.
const CONSONANTS: [string, string][] = ([
  ['chh', 'छ'], ['kh', 'ख'], ['gh', 'घ'], ['ch', 'च'], ['jh', 'झ'], ['th', 'थ'], ['dh', 'ध'], ['ph', 'फ'], ['bh', 'भ'], ['sh', 'श'], ['ck', 'क'],
  ['k', 'क'], ['g', 'ग'], ['c', 'क'], ['j', 'ज'], ['t', 'ट'], ['d', 'ड'], ['n', 'न'], ['p', 'प'], ['b', 'ब'], ['m', 'म'], ['y', 'य'], ['r', 'र'],
  ['l', 'ल'], ['v', 'व'], ['w', 'व'], ['s', 'स'], ['h', 'ह'], ['f', 'फ'], ['z', 'झ'], ['x', 'क्स'], ['q', 'क'],
] as [string, string][]);
// Vowels: [at the start of a syllable, after a consonant].
const VOWELS: [string, string, string][] = [
  ['aa', 'आ', 'ा'], ['ai', 'ऐ', 'ै'], ['au', 'औ', 'ौ'], ['ee', 'ई', 'ी'], ['ea', 'ई', 'ी'], ['ie', 'ई', 'ी'], ['ii', 'ई', 'ी'], ['oo', 'ऊ', 'ू'],
  ['ou', 'ऊ', 'ू'], ['oa', 'ओ', 'ो'], ['ay', 'ए', 'े'], ['ey', 'ए', 'े'], ['ow', 'ओ', 'ो'],
  ['a', 'अ', ''], ['e', 'ए', 'े'], ['i', 'इ', 'ि'], ['o', 'ओ', 'ो'], ['u', 'उ', 'ु'],
];
const VIRAMA = '्', ANUSVARA = 'ं';
const NASAL_BEFORE = /^[kgcjtdpbsfzx]/;

function spelledInMarathi(word: string): string {
  let latin = word.toLowerCase()
    .replace(/c(?=[eiy])/g, 's')
    // A word with no other vowel: "dry", "fry".
    .replace(/^([^aeiouy]+)y$/, '$1aai')
    .replace(/([^aeiou])y$/, '$1ee')
    // Silent e: "cake", "lime", "rose", "tube"; otherwise dropped after a consonant ("cheese").
    .replace(/(^|[^aeiou])([aeiou])([bdfgklmnprstvz])e$/, (_, before: string, vowel: string, consonant: string) =>
      before + ({ a: 'e', e: 'ee', i: 'aai', o: 'o', u: 'oo' } as Record<string, string>)[vowel] + consonant)
    .replace(/([aeiou].*[^aeiou])e$/, '$1')
    .replace(/([^aeiou])i$/, '$1ee')
    // A doubled consonant at the end or before another consonant is one sound ("roll", "sizzling").
    .replace(/([^aeiou])\1(?=[^aeiou]|$)/g, '$1');
  let out = '';
  let pendingConsonant = false;
  while (latin) {
    const vowel = VOWELS.find(([letters]) => latin.startsWith(letters));
    if (vowel) {
      latin = latin.slice(vowel[0].length);
      if (!pendingConsonant) out += vowel[1];
      else out += vowel[0] === 'a' && !latin ? 'ा' : vowel[2];
      pendingConsonant = false;
      continue;
    }
    const consonant = CONSONANTS.find(([letters]) => latin.startsWith(letters));
    if (!consonant) { out += latin[0]; latin = latin.slice(1); pendingConsonant = false; continue; }
    latin = latin.slice(consonant[0].length);
    // n or m after a vowel and before another consonant is a nasal sound: "manchurian" → मंचु….
    if ((consonant[0] === 'n' || consonant[0] === 'm') && !pendingConsonant && out && NASAL_BEFORE.test(latin) && !VOWELS.some(([letters]) => latin.startsWith(letters))) {
      out += ANUSVARA;
      continue;
    }
    if (pendingConsonant) out += VIRAMA;
    out += consonant[1];
    pendingConsonant = true;
  }
  return out;
}

function marathiWord(word: string): { text: string; known: boolean } {
  const key = word.toLowerCase();
  const known = TO_MARATHI.get(key) ?? (key.length > 3 && key.endsWith('s') ? TO_MARATHI.get(key.slice(0, -1)) : undefined);
  return known ? { text: known, known: true } : { text: spelledInMarathi(word), known: false };
}

// "Veg Manchow Soup" → "व्हेज मंचाऊ सूप". Digits, spaces and other characters are kept.
function translateEnglish(text: string): MenuTranslation {
  let fromDictionary = true;
  let rest = text.trim();
  for (const phrase of ENGLISH_PHRASES) rest = rest.replace(new RegExp(`\\b${phrase.replace(/ /g, '\\s+')}\\b`, 'gi'), TO_MARATHI.get(phrase)!);
  const translated = rest.replace(/\s*&\s*/g, ' अँड ').replace(/[A-Za-z]+/g, word => {
    const result = marathiWord(word);
    if (!result.known) fromDictionary = false;
    return result.text;
  });
  return { text: translated.replace(/\s+/g, ' ').trim(), fromDictionary };
}

// ---- Marathi → English ----
const titleCase = (word: string) => word.charAt(0).toUpperCase() + word.slice(1);

// "पनीर बटर मसाला" → "Paneer Butter Masala"; null unless every Marathi word is in the dictionary.
function translateMarathi(text: string): MenuTranslation | null {
  const words = text.trim().split(/\s+/).filter(Boolean);
  if (!words.length) return null;
  const english: string[] = [];
  for (const word of words) {
    if (!/\p{Script=Devanagari}/u.test(word)) { english.push(word); continue; }
    const digits = word.replace(/[०-९]/g, digit => String(digit.charCodeAt(0) - 0x0966));
    if (/^\d+$/.test(digits)) { english.push(digits); continue; }
    const found = TO_ENGLISH.get(marathiKey(word));
    if (!found) return null;
    english.push(...found.split(' ').map(titleCase));
  }
  return { text: english.join(' '), fromDictionary: true };
}

// Each distinct name or heading is translated once and reused (a heading shared by many products,
// a repeated product name). The results are pure, so the cache only saves work; it holds no data
// beyond this page and is bounded.
const CACHE_LIMIT = 2000;
const cache = new Map<string, MenuTranslation | null>();
function cached(key: string, translate: () => MenuTranslation | null) {
  if (cache.has(key)) return cache.get(key)!;
  if (cache.size >= CACHE_LIMIT) cache.clear();
  const result = translate();
  cache.set(key, result);
  return result;
}
export const englishToMarathi = (text: string): MenuTranslation => cached(`en:${text}`, () => translateEnglish(text))!;
export const marathiToEnglish = (text: string): MenuTranslation | null => cached(`mr:${text}`, () => translateMarathi(text));
