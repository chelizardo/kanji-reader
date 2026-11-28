// Kanji dictionary (KANJIDIC2) and stroke data (KanjiVG), loaded on demand.
let dict = null, strokes = null, strokesP = null;

export async function loadDict() {
  if (!dict) dict = await (await fetch('data/kanji.json')).json();
  return dict;
}
export function loadStrokes() {
  if (!strokesP) strokesP = fetch('data/strokes.json').then(r => r.json()).then(j => (strokes = j));
  return strokesP;
}
export const isKanji = ch => !!dict && !!dict[ch];

// [grade, jlpt, freq, strokes, meanings, on, kun]
export function info(ch) {
  const e = dict && dict[ch];
  if (!e) return null;
  return { ch, grade: e[0], jlpt: e[1], freq: e[2], strokes: e[3], meanings: e[4], on: e[5], kun: e[6] };
}
export function strokePaths(ch) { return strokes ? strokes[ch] || null : null; }

export function metaLine(i) {
  const bits = [];
  if (i.grade) bits.push(i.grade <= 6 ? `Grade ${i.grade}` : i.grade === 8 ? 'Secondary school' : 'Jinmeiyō');
  if (i.jlpt) bits.push(`old JLPT N${i.jlpt}`);
  if (i.strokes) bits.push(`${i.strokes} strokes`);
  if (i.freq) bits.push(`#${i.freq} most common`);
  return bits.join(' · ');
}
export const readingLine = i => [...i.on, ...i.kun].slice(0, 6).join('、 ');

// ---- example words (JMdict common words) ----
let words = null, byKanji = null, wordsP = null;
export function loadWords() {
  if (!wordsP) wordsP = fetch('data/words.json').then(r => r.json()).then(w => {
    words = w; byKanji = {};
    w.forEach((x, i) => { for (const ch of new Set(x[0])) if (dict[ch]) (byKanji[ch] ||= []).push(i); });
  });
  return wordsP;
}
const occurrences = (text, s) => { let n = 0, i = 0; while ((i = text.indexOf(s, i)) !== -1) { n++; i += s.length; } return n; };
// Verbs/adjectives are conjugated in real text (行く → 行った, 見る → 見たい): drop the final
// kana and accept any hiragana after the stem.
const VERB_END = /[うくぐすつぬぶむるい]$/;
function inBookCount(text, w) {
  if (w.length > 1 && VERB_END.test(w) && /[一-鿿々]/.test(w.slice(0, -1))) {
    const stem = w.slice(0, -1).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    return (text.match(new RegExp(stem + '[ぁ-ゟ]', 'g')) || []).length;
  }
  return occurrences(text, w);
}
// Words containing ch: ones in the current book first, then short words made of common kanji.
export function wordsFor(ch, bookText = '') {
  if (!byKanji) return [];
  const commonness = w => [...w].reduce((s, c) => s + (dict[c] ? dict[c][2] || 3000 : 0), 0);
  return (byKanji[ch] || []).map(i => {
    const w = words[i];
    const solo = w[0] === ch; // the kanji as a word by itself: no book count (every compound would inflate it)
    return { word: w[0], reading: w[1], def: w[2], inBook: bookText && !solo ? inBookCount(bookText, w[0]) : 0,
      score: w[0].length * 1000 + commonness(w[0]) + (w[3] ? 5000 : 0) };
  }).sort((a, b) => b.inBook - a.inBook || a.score - b.score);
}

// Sort key: school grade first (1-6, then 8, 9), then frequency
export const easeKey = i => (i ? (i.grade || 10) * 10000 + (i.freq || 9999) : 1e9);
