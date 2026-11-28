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

// Sort key: school grade first (1-6, then 8, 9), then frequency
export const easeKey = i => (i ? (i.grade || 10) * 10000 + (i.freq || 9999) : 1e9);
