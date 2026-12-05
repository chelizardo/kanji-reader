// Packs KANJIDIC2 + KanjiVG into compact JSON for the app.
// Usage: node tools/pack.js <raw_dir> <out_dir>
const fs = require('fs');
const path = require('path');
const [raw, out] = process.argv.slice(2);

// ---- KANJIDIC2 ----
const dic = fs.readFileSync(path.join(raw, 'kanjidic2.xml'), 'utf8');
const kanji = {};
const unesc = s => s.replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'");
for (const m of dic.matchAll(/<character>([\s\S]*?)<\/character>/g)) {
  const c = m[1];
  const lit = (c.match(/<literal>(.*?)<\/literal>/) || [])[1];
  if (!lit) continue;
  const num = re => { const x = c.match(re); return x ? +x[1] : 0; };
  const grade = num(/<grade>(\d+)<\/grade>/);
  const strokes = num(/<stroke_count>(\d+)<\/stroke_count>/);
  const freq = num(/<freq>(\d+)<\/freq>/);
  const jlpt = num(/<jlpt>(\d+)<\/jlpt>/);
  const on = [...c.matchAll(/<reading r_type="ja_on">(.*?)<\/reading>/g)].map(x => x[1]);
  const kun = [...c.matchAll(/<reading r_type="ja_kun">(.*?)<\/reading>/g)].map(x => x[1]);
  const mean = [...c.matchAll(/<meaning>(.*?)<\/meaning>/g)].map(x => unesc(x[1]));
  if (!on.length && !kun.length && !mean.length) continue;
  kanji[lit] = [grade, jlpt, freq, strokes, mean, on, kun];
}

// ---- KanjiVG (base forms only; paths in stroke order) ----
const vg = fs.readFileSync(path.join(raw, 'kanjivg.xml'), 'utf8');
const strokes = {};
for (const m of vg.matchAll(/<kanji id="kvg:kanji_([0-9a-f]{5})">([\s\S]*?)<\/kanji>/g)) {
  const ch = String.fromCodePoint(parseInt(m[1], 16));
  if (!kanji[ch]) continue; // only characters we have dictionary entries for
  const ds = [...m[2].matchAll(/<path [^>]*\bd="([^"]+)"/g)].map(x => x[1].replace(/\s+/g, ' ').trim());
  if (ds.length) strokes[ch] = ds;
}

fs.mkdirSync(out, { recursive: true });
fs.writeFileSync(path.join(out, 'kanji.json'), JSON.stringify(kanji));
fs.writeFileSync(path.join(out, 'strokes.json'), JSON.stringify(strokes));
const sz = f => (fs.statSync(path.join(out, f)).size / 1e6).toFixed(2) + ' MB';
console.log('kanji entries', Object.keys(kanji).length, sz('kanji.json'));
console.log('stroke entries', Object.keys(strokes).length, sz('strokes.json'));
console.log('sample 読', JSON.stringify(kanji['読']), (strokes['読'] || []).length, 'strokes');
console.log('stroke count mismatches (dic vs vg):',
  Object.keys(strokes).filter(k => kanji[k][3] && kanji[k][3] !== strokes[k].length).length);

// ---- JMdict common words (jmdict-simplified, English) ----
// words.json: [[written form, reading, definition, usuallyKana(0/1), class], ...] for words containing kanji
// class: how the word conjugates, for the translator ('v1' ichidan, 'v5' godan, 'vk' 来る, 'vs' する, 'adj' i-adjective; space-separated; '' = doesn't)
const wordClass = senses => [...new Set(senses.flatMap(s => s.partOfSpeech).map(p =>
  /^v1/.test(p) ? 'v1' : /^v5/.test(p) ? 'v5' : p === 'vk' ? 'vk' : /^vs-[is]$/.test(p) ? 'vs' : /^adj-ix?$/.test(p) ? 'adj' : '').filter(Boolean))].join(' ');
const jmFile = fs.readdirSync(raw).find(f => /^jmdict-eng-common.*\.json$/.test(f));
if (jmFile) {
  const jm = JSON.parse(fs.readFileSync(path.join(raw, jmFile), 'utf8'));
  const words = [];
  for (const w of jm.words) {
    const k = w.kanji.find(x => x.common) || w.kanji[0];
    if (!k || ![...k.text].some(ch => kanji[ch])) continue;
    const kana = w.kana.find(x => x.common && (x.appliesToKanji.includes('*') || x.appliesToKanji.includes(k.text))) || w.kana[0];
    const senses = w.sense.filter(s => s.appliesToKanji.includes('*') || s.appliesToKanji.includes(k.text)).slice(0, 3);
    const def = senses.map(s => s.gloss.slice(0, 3).map(g => g.text).join(', ')).join('; ');
    if (!def) continue;
    words.push([k.text, kana ? kana.text : '', def, senses[0] && senses[0].misc.includes('uk') ? 1 : 0, wordClass(senses)]);
  }
  fs.writeFileSync(path.join(out, 'words.json'), JSON.stringify(words));
  console.log('words', words.length, sz('words.json'));
  console.log('sample', JSON.stringify(words.filter(w => w[0].includes('町')).slice(0, 4)));
}
