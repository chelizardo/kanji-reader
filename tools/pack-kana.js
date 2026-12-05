// Kana-only common words (ケーキ, ちょっと, とても…) for the word-by-word translator.
// words.json holds only words with kanji; this adds the rest.  node tools/pack-kana.js _data_raw docs/data
const fs = require('fs'), path = require('path');
const wordClass = senses => [...new Set(senses.flatMap(s => s.partOfSpeech).map(p =>
  /^v1/.test(p) ? 'v1' : /^v5/.test(p) ? 'v5' : p === 'vk' ? 'vk' : /^vs-[is]$/.test(p) ? 'vs' : /^adj-ix?$/.test(p) ? 'adj' : '').filter(Boolean))].join(' ');
const [raw, out] = process.argv.slice(2);
const jmFile = fs.readdirSync(raw).find(f => /^jmdict-eng-common.*\.json$/.test(f));
const jm = JSON.parse(fs.readFileSync(path.join(raw, jmFile), 'utf8'));
const words = [];
for (const w of jm.words) {
  if (w.kanji.length) continue;
  const kana = w.kana.find(x => x.common) || w.kana[0];
  const def = w.sense.slice(0, 3).map(s => s.gloss.slice(0, 3).map(g => g.text).join(', ')).join('; ');
  if (kana && def) words.push([kana.text, kana.text, def, 1, wordClass(w.sense.slice(0, 3))]);
}
fs.writeFileSync(path.join(out, 'kana-words.json'), JSON.stringify(words));
console.log('kana words', words.length, (fs.statSync(path.join(out, 'kana-words.json')).size / 1024).toFixed(0) + ' KB');
console.log(JSON.stringify(words.filter(w => ['ケーキ', 'ちょっと', 'とても', 'ここ', 'もう'].includes(w[0]))));
