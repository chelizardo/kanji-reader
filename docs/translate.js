// Translate a phrase: whole (Google Translate, online) and word by word (offline, from the
// app's own dictionary, with conjugated verbs/adjectives traced back to their dictionary form).
import { loadDict, loadWords, info } from './kanji.js';

// ---------- dictionary index ----------
let bySurface = null, byReading = null, words = null, readyP = null;
function ready() {
  if (!readyP) readyP = (async () => {
    await loadDict();
    const [w1, w2] = await Promise.all(['data/words.json', 'data/kana-words.json'].map(u => fetch(u).then(r => r.json())));
    words = w1.concat(w2);
    bySurface = new Map(); byReading = new Map();
    words.forEach((w, i) => {
      (bySurface.get(w[0]) || bySurface.set(w[0], []).get(w[0])).push(i);
      (byReading.get(w[1]) || byReading.set(w[1], []).get(w[1])).push(i);
    });
  })();
  return readyP;
}
export { ready as loadSegmenter };

// Little grammar words the common-word list leaves out (particles, the copula, sentence endings).
const GRAMMAR = {
  'は': 'topic marker ("as for…")', 'が': 'subject marker; but', 'を': 'object marker', 'に': 'to, at, in, for',
  'へ': 'toward, to', 'で': 'at, in; by means of', 'と': 'and, with; quote marker', 'も': 'also, too; even',
  'の': "'s, of; (explains / softens)", 'か': 'question marker; or', 'ね': "right?, isn't it", 'よ': '(emphasis) you know, I tell you',
  'な': "(casual emphasis); don't (after a verb)", 'わ': '(soft emphasis)', 'ぞ': '(strong emphasis)', 'ぜ': '(rough emphasis)',
  'さ': '(casual filler / emphasis)', 'や': 'and (among others); oh!', 'から': 'from; because', 'まで': 'until, as far as',
  'より': 'than; from', 'だけ': 'only, just', 'しか': 'only (with a negative)', 'ばかり': 'only, nothing but; just (did)',
  'など': 'and so on, such as', 'って': '(quotes: "…" she said; as for…)', 'けど': 'but, although', 'けれど': 'but, although',
  'けれども': 'but, although', 'でも': 'but; even, or something', 'のに': 'even though; in order to', 'ので': 'because, so',
  'だ': 'is (plain)', 'です': 'is (polite)', 'でした': 'was (polite)', 'だった': 'was (plain)', 'じゃない': 'is not',
  'ではない': 'is not', 'じゃありません': 'is not (polite)', 'ではありません': 'is not (polite)', 'でしょう': 'probably; right?',
  'だろう': 'probably; I wonder', 'だろ': 'right?, probably', 'じゃ': 'well then; (= では)', 'では': 'well then; in, at (+ topic)',
  'もう': 'already; more; (not) anymore', 'まだ': 'still; (not) yet', 'いい': 'good, fine, OK', 'よく': 'well; often',
  'そう': 'so, like that; looks like', 'こう': 'like this', 'ああ': 'like that; ah!', 'どう': 'how, what way',
  'さん': 'Mr./Ms. (name suffix)', 'ちゃん': '(cute name suffix)', 'くん': '(name suffix, boys)', 'さま': '(very polite name suffix)',
  'たち': '(plural: …and others)', 'ください': 'please (give / do)', 'ん': '(explanatory, = の)', 'のだ': '(explanatory)',
  'んだ': '(explanatory: it is that…)', 'んです': '(explanatory, polite)', 'のです': '(explanatory, polite)', 'ちょっと': 'a little; hey',
  'とても': 'very', 'すごく': 'very, terribly', 'ほら': 'look!, see?', 'ええ': 'yes; eh?', 'うん': 'yeah', 'はい': 'yes', 'いいえ': 'no',
  'ほど': 'extent; as … as', 'ごろ': 'around (a time)', 'ずつ': 'each, at a time', 'くらい': 'about, around', 'ぐらい': 'about, around',
};

// grammar words that conjugate (います, いない, あった)
const GRAMMAR_VERBS = { 'いる': 'to be, to exist (people, animals); is …ing (after て)', 'ある': 'to be, to exist (things); to have',
  'する': 'to do, to make', 'なる': 'to become', 'ない': 'not; there is none', 'くれる': 'to give (to me); does for me',
  'もらう': 'to receive; have someone do', 'あげる': 'to give; does for someone', 'しまう': 'to finish; end up …ing', 'みる': 'to see; try …ing' };
// pronouns and question words the word list keeps under another reading
Object.assign(GRAMMAR, { 'みんな': 'everyone, all', 'なに': 'what', 'なん': 'what', 'だれ': 'who', 'いつ': 'when', 'あなた': 'you',
  'かれ': 'he; boyfriend', 'ここ': 'here', 'そこ': 'there', 'あそこ': 'over there', 'どこ': 'where',
  'これ': 'this', 'それ': 'that, it', 'あれ': 'that (over there)', 'どれ': 'which', 'この': 'this …', 'その': 'that …', 'あの': 'that … (over there); um',
  'どの': 'which …', 'あり': 'there is (= ある)', 'なし': 'without, none', 'かのじょ': 'she; girlfriend', 'おれ': 'I, me (rough, male)', 'きみ': 'you (familiar)', 'ぼく': 'I, me (boys)' });
Object.assign(GRAMMAR, GRAMMAR_VERBS);

// ---------- conjugation (traced backwards) ----------
// [conjugated ending, dictionary ending, word types the conjugated form may have, type it turns into, what it means]
// '*' = the word as it stands in the text. v1 = ichidan verb, v5 = godan, vk = 来る, vs = する, adj = i-adjective.
const R = [];
const add = (from, to, rin, rout, why) => R.push([from, to, rin, rout, why]);
const G5 = [['う', 'わ', 'い', 'え', 'お', 'っ'], ['く', 'か', 'き', 'け', 'こ', 'い'], ['ぐ', 'が', 'ぎ', 'げ', 'ご', 'い'],
  ['す', 'さ', 'し', 'せ', 'そ', 'し'], ['つ', 'た', 'ち', 'て', 'と', 'っ'], ['ぬ', 'な', 'に', 'ね', 'の', 'ん'],
  ['ぶ', 'ば', 'び', 'べ', 'ぼ', 'ん'], ['む', 'ま', 'み', 'め', 'も', 'ん'], ['る', 'ら', 'り', 'れ', 'ろ', 'っ']];
const FIN = ['*'], TE = ['*', 'te'];
// past / te / tara / tari share one shape
const taForms = [['た', 'past', FIN], ['て', 'te-form', TE], ['たら', 'if / when', FIN], ['たり', 'doing things like', FIN]];
for (const [ta, why, rin] of taForms) {
  const da = ta.replace('た', 'だ').replace('て', 'で');
  add(ta, 'る', rin, 'v1', why);
  for (const [u, , , , , t] of G5) {
    if (t === 'い') add((u === 'ぐ' ? 'い' + da : 'い' + ta), u, rin, 'v5', why);
    else if (t === 'し') add('し' + ta, u, rin, 'v5', why);
    else add(t + (t === 'ん' ? da : ta), u, rin, 'v5', why);
  }
  add('いっ' + ta, 'いく', rin, 'v5', why); add('行っ' + ta, '行く', rin, 'v5', why);   // 行く is irregular
  add('き' + ta, 'くる', rin, 'vk', why); add('来' + ta, '来る', rin, 'vk', why);
  add('し' + ta, 'する', rin, 'vs', why);
  add('かっ' + ta, 'い', rin, 'adj', why);
}
add('くて', 'い', TE, 'adj', 'te-form');
// negative (ない behaves like an i-adjective, so なかった / なくて chain on)
add('ない', 'る', ['*', 'adj'], 'v1', 'negative');
for (const [u, a] of G5) add(a + 'ない', u, ['*', 'adj'], 'v5', 'negative');
add('こない', 'くる', ['*', 'adj'], 'vk', 'negative'); add('来ない', '来る', ['*', 'adj'], 'vk', 'negative');
add('しない', 'する', ['*', 'adj'], 'vs', 'negative');
add('くない', 'い', ['*', 'adj'], 'adj', 'negative');
add('ず', 'る', FIN, 'v1', 'without / not'); for (const [u, a] of G5) add(a + 'ず', u, FIN, 'v5', 'without / not');
add('せず', 'する', FIN, 'vs', 'without / not');
// polite (ます) and other endings on the stem
const STEM = [['', 'る', 'v1'], ...G5.map(([u, , i]) => [i, u, 'v5']), ['き', 'くる', 'vk'], ['来', '来る', 'vk'], ['し', 'する', 'vs']];
const onStem = [['ます', 'polite', FIN], ['ました', 'polite past', FIN], ['ません', 'polite negative', FIN],
  ['ませんでした', 'polite negative past', FIN], ['ましょう', "let's", FIN], ['まして', 'polite te-form', TE],
  ['たい', 'want to', ['*', 'adj']], ['ながら', 'while', FIN], ['なさい', 'do it! (gentle order)', FIN],
  ['すぎる', 'too much', ['*', 'v1']], ['やすい', 'easy to', ['*', 'adj']], ['にくい', 'hard to', ['*', 'adj']],
  ['かた', 'way of', FIN], ['方', 'way of', FIN]];
for (const [end, why, rin] of onStem) for (const [st, u, t] of STEM) {
  if (st === '' && end.length < 2) continue;
  add(st + end, u, rin, t, why);
}
// can / is done / make do
add('られる', 'る', ['*', 'v1'], 'v1', 'can / is done'); add('れる', 'る', ['*', 'v1'], 'v1', 'can');
add('させる', 'る', ['*', 'v1'], 'v1', 'make / let do');
for (const [u, a, , e] of G5) {
  add(a + 'れる', u, ['*', 'v1'], 'v5', 'is done'); add(e + 'る', u, ['*', 'v1'], 'v5', 'can');
  add(a + 'せる', u, ['*', 'v1'], 'v5', 'make / let do');
}
add('こられる', 'くる', ['*', 'v1'], 'vk', 'can / is done'); add('来られる', '来る', ['*', 'v1'], 'vk', 'can / is done');
add('される', 'する', ['*', 'v1'], 'vs', 'is done'); add('させる', 'する', ['*', 'v1'], 'vs', 'make / let do');
// let's / will (volitional), orders, if
add('よう', 'る', FIN, 'v1', "let's / I'll"); for (const [u, , , , o] of G5) add(o + 'う', u, FIN, 'v5', "let's / I'll");
add('こよう', 'くる', FIN, 'vk', "let's / I'll"); add('しよう', 'する', FIN, 'vs', "let's / I'll");
add('ろ', 'る', FIN, 'v1', 'do it! (order)'); for (const [u, , , e] of G5) if (u !== 'つ') add(e, u, FIN, 'v5', 'do it! (order)');
add('こい', 'くる', FIN, 'vk', 'come! (order)'); add('しろ', 'する', FIN, 'vs', 'do it! (order)');
add('れば', 'る', FIN, 'v1', 'if'); for (const [u, , , e] of G5) add(e + 'ば', u, FIN, 'v5', 'if');
add('くれば', 'くる', FIN, 'vk', 'if'); add('すれば', 'する', FIN, 'vs', 'if'); add('ければ', 'い', FIN, 'adj', 'if');
// adjectives
add('く', 'い', FIN, 'adj', 'adverb (…ly)'); add('さ', 'い', FIN, 'adj', '…ness'); add('そう', 'い', FIN, 'adj', 'looks');
add('すぎる', 'い', ['*', 'v1'], 'adj', 'too');
// helper verbs after the te-form
const afterTe = [['いる', 'is …ing / has …ed', 'v1'], ['る', 'is …ing', 'v1'], ['しまう', 'end up / completely', 'v5'],
  ['おく', 'do in advance', 'v5'], ['ある', 'has been done', 'v5'], ['いく', 'go on …ing', 'v5'], ['くる', 'come to / start', 'vk'],
  ['みる', 'try …ing', 'v1'], ['くれる', 'does for me', 'v1'], ['もらう', 'have someone do', 'v5'], ['あげる', 'does for someone', 'v1'],
  ['ほしい', 'want someone to', 'adj'], ['ください', 'please', '*'], ['も', 'even if', '*'], ['は', '(must not / topic)', '*']];
for (const [h, why, t] of afterTe) {
  const rin = t === '*' ? FIN : ['*', t];
  add('て' + h, 'て', rin, 'te', why); add('で' + h, 'で', rin, 'te', why);
}
add('ちゃう', 'て', ['*', 'v5'], 'te', 'end up / completely'); add('じゃう', 'で', ['*', 'v5'], 'te', 'end up / completely');
add('とく', 'て', ['*', 'v5'], 'te', 'do in advance'); add('どく', 'で', ['*', 'v5'], 'te', 'do in advance');

// What a dictionary form must end with, for its type
const ENDS = { v1: /る$/, v5: /[うくぐすつぬぶむる]$/, vk: /(くる|来る)$/, vs: /する$/, adj: /い$/ };

export function deinflect(s) {
  const out = [{ base: s, type: '*', why: [] }], seen = new Set([s + '|*']);
  for (let k = 0; k < out.length && out.length < 200; k++) {
    const c = out[k];
    if (c.why.length >= 6) continue;
    for (const [from, to, rin, rout, why] of R) {
      if (!c.base.endsWith(from) || !rin.includes(c.type)) continue;
      const base = c.base.slice(0, -from.length) + to;
      if (!base || base === to && rout !== 'te' && to.length < 2 && !/[来]/.test(base)) continue;
      const key = base + '|' + rout;
      if (seen.has(key)) continue;
      seen.add(key);
      out.push({ base, type: rout, why: [why, ...c.why] });
    }
  }
  return out.filter(c => c.type === '*' || (ENDS[c.type] && ENDS[c.type].test(c.base)));
}

// ---------- splitting a phrase into words ----------
const KANA = /^[ぁ-ゟァ-ヿー]+$/;
const JP = /[぀-ヿ一-鿿々〆ヵヶ]/;
const toHira = s => s.replace(/[ァ-ヶ]/g, c => String.fromCharCode(c.charCodeAt(0) - 0x60));

function lookup(s) {
  // entries for one written form: kanji spelling first, then kana spelling (kana-only text)
  const ids = [...(bySurface.get(s) || [])];
  if (KANA.test(s)) for (const i of byReading.get(toHira(s)) || []) if (!ids.includes(i)) ids.push(i);
  return ids.map(i => words[i]);
}
// how basic a word's kanji are: its hardest kanji's school grade (1-6, then 8-10), so すき = 好き, not 隙
const plainness = w => Math.max(0, ...[...w].map(c => info(c)?.grade || (info(c) ? 10 : 0)));
const rank = (e, s) => (e[0] === s ? 100 : 0) + e[3] * 4 - plainness(e[0]);
function best(entries, s) {
  // prefer: exact spelling; for kana text, words usually written in kana, then the one with easier kanji
  const kana = KANA.test(s);
  return [...entries].sort((a, b) => (b[0] === s) - (a[0] === s) || (kana ? rank(b, s) - rank(a, s) : 0))[0];
}

// Every word that could start at position i (the best reading per length).
function matchesAt(chars, i) {
  const out = [];
  for (let len = Math.min(14, chars.length - i); len >= 1; len--) {
    const piece = chars.slice(i, i + len);
    if (piece.some(c => !JP.test(c))) continue;
    const s = piece.join('');
    if (GRAMMAR[s]) { out.push({ text: s, len, base: s, why: [], gloss: GRAMMAR[s], grammar: true, cost: 0.8 }); continue; }
    let top = null, topScore = -Infinity;
    for (const c of deinflect(s)) {
      if (c.why.length && GRAMMAR_VERBS[c.base]) {
        const sc = 500 - c.why.length;   // いた in kana text is いる, not 板
        if (sc > topScore) { topScore = sc; top = { text: s, len, base: c.base, why: c.why, gloss: GRAMMAR_VERBS[c.base], grammar: true, cost: 1 }; }
        continue;
      }
      let es = lookup(c.base);
      // a traced-back word must conjugate that way (まって is 待つ, not 丸; しなかった is する, not 市内)
      if (c.type !== '*') es = es.filter(x => (x[4] || '').split(' ').includes(c.type));
      if (!es.length) continue;
      const e = best(es, c.base);
      // spelled as in the dictionary beats a kana match; a word usually written in kana beats one that isn't; fewer steps win
      const sc = rank(e, c.base) - c.why.length * 1000;   // the fewest conjugation steps win
      if (sc <= topScore) continue;
      topScore = sc;
      // kana written where the word is normally kanji: a weaker guess
      // one kana alone is rarely a word of its own (え, ん, き): only when nothing else fits
      let cost = s.length === 1 && KANA.test(s) ? 3 : !KANA.test(s) || e[3] || e[0] === c.base ? 1 : 1.5;
      // 今日は is also "hello": when the word is just another word + は, prefer the split
      if (!c.why.length && /[はわ]$/.test(s) && s.length > 1 && lookup(s.slice(0, -1)).length) cost = 2.1;
      // kana-only text can mean several words (きのう = yesterday / function): show the others too
      const alts = KANA.test(s) && !e[3] && e[0] !== s ? es.filter(x => x !== e).sort((a, b) => plainness(a[0]) - plainness(b[0])).slice(0, 2).map(x => x[0] + ' ' + x[2].split(/[;,]/)[0]) : [];
      top = { text: s, len, base: e[0], reading: e[1], why: c.why, gloss: e[2], cost, alts };
    }
    if (top) out.push(top);
  }
  return out;
}

// Split into words: fewest, surest pieces over the whole phrase (so これはいい = これ / は / いい, not これ / はい / い).
export function segment(text) {
  const chars = [...text], n = chars.length;
  const cost = new Array(n + 1).fill(Infinity), pick = new Array(n + 1);
  cost[n] = 0;
  for (let i = n - 1; i >= 0; i--) {
    const ch = chars[i];
    if (!JP.test(ch)) { cost[i] = cost[i + 1]; pick[i] = { text: ch, len: 1, plain: true }; continue; }
    const k = info(ch);
    // 4つ = four (things): つ after a number is the counter, not the start of a word
    if (ch === 'つ' && i > 0 && /[0-9０-９一二三四五六七八九十]/.test(chars[i - 1])) {
      cost[i] = 0.8 + cost[i + 1]; pick[i] = { text: 'つ', len: 1, base: 'つ', why: [], gloss: '(counter for things: 4つ = four)', grammar: true }; continue;
    }
    const opts = [...matchesAt(chars, i),
      k ? { text: ch, len: 1, base: ch, why: [], gloss: k.meanings.slice(0, 3).join(', '), reading: [...k.kun, ...k.on].slice(0, 2).join('、'), kanjiOnly: true, cost: 3 }
        : { text: ch, len: 1, unknown: true, why: [], cost: 5 }];
    for (const m of opts) {   // longest first, so ties keep the longer word
      const c = m.cost + cost[i + m.len];
      if (c < cost[i] - 1e-9) { cost[i] = c; pick[i] = m; }
    }
  }
  const out = [];
  for (let i = 0; i < n;) {
    const m = pick[i], last = out[out.length - 1];
    if (m.plain) { if (last?.plain) last.text += m.text; else out.push({ ...m }); }
    else if (m.unknown && last?.unknown) last.text += m.text;   // unknown kana stay together
    else out.push({ ...m });
    i += m.len;
  }
  return out.filter(p => !p.plain || p.text.trim());
}

// ---------- whole phrase: Google Translate ----------
const CACHE_KEY = 'kr-tr-cache';
let cache = {};
try { cache = JSON.parse(localStorage.getItem(CACHE_KEY) || '{}'); } catch {}
function remember(text, en) {
  cache[text] = en;
  const keys = Object.keys(cache);
  if (keys.length > 400) for (const k of keys.slice(0, keys.length - 400)) delete cache[k];
  try { localStorage.setItem(CACHE_KEY, JSON.stringify(cache)); } catch {}
}
export async function google(text) {
  if (cache[text]) return cache[text];
  const q = encodeURIComponent(text);
  let en = null;
  try {
    const r = await fetch(`https://translate.googleapis.com/translate_a/single?client=gtx&sl=ja&tl=en&dt=t&q=${q}`);
    if (r.ok) en = (await r.json())[0].map(p => p[0]).filter(Boolean).join('');
  } catch {}
  if (!en) {   // second door into the same service
    const r = await fetch(`https://clients5.google.com/translate_a/t?client=dict-chrome-ex&sl=ja&tl=en&q=${q}`);
    if (!r.ok) throw new Error('Google said ' + r.status);
    const j = await r.json();
    en = Array.isArray(j) ? (Array.isArray(j[0]) ? j[0][0] : j[0]) : j?.sentences?.map(s => s.trans).join('');
  }
  if (!en) throw new Error('no translation came back');
  remember(text, en);
  return en;
}

// ---------- panel ----------
const esc = s => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const panel = document.createElement('div');
panel.id = 'trPanel'; panel.hidden = true;
panel.innerHTML = `<div class="tr-head"><span class="tr-title">Translate</span>
  <button class="icon tr-close" aria-label="Close">×</button></div>
  <div class="tr-jp"></div>
  <div class="tr-tabs"><button class="trtab" data-tr="whole">Whole</button><button class="trtab" data-tr="words">Word by word</button></div>
  <div class="tr-body"></div>`;
document.body.appendChild(panel);
const jpEl = panel.querySelector('.tr-jp'), body = panel.querySelector('.tr-body');
panel.querySelector('.tr-close').onclick = () => hide();
let curText = '', tab = localStorage.getItem('kr-tr-tab') || 'whole', job = 0;
panel.querySelectorAll('[data-tr]').forEach(b => (b.onclick = () => { tab = b.dataset.tr; localStorage.setItem('kr-tr-tab', tab); render(); }));

export const isOpen = () => !panel.hidden;
export function hide() { panel.hidden = true; }
export function open(text) {
  text = (text || '').replace(/\s+/g, ' ').trim();
  if (!text) return;
  curText = text;
  panel.hidden = false;
  jpEl.textContent = text;
  render();
}
async function render() {
  panel.querySelectorAll('[data-tr]').forEach(b => b.classList.toggle('on', b.dataset.tr === tab));
  const my = ++job, text = curText;
  if (tab === 'whole') {
    jpEl.textContent = text;
    body.innerHTML = cache[text] ? `<div class="tr-en">${esc(cache[text])}</div>` : '<div class="tr-wait">Translating…</div>';
    if (cache[text]) return;
    try {
      const en = await google(text);
      if (my === job) body.innerHTML = `<div class="tr-en">${esc(en)}</div><div class="tr-note">Google Translate</div>`;
    } catch (e) {
      if (my === job) body.innerHTML = `<div class="tr-err">${navigator.onLine ? 'Could not translate: ' + esc(e.message) : 'Whole-phrase translation needs internet.'}<br>Word by word works offline.</div>`;
    }
    return;
  }
  body.innerHTML = '<div class="tr-wait">Looking up words…</div>';
  await ready();
  if (my !== job) return;
  const parts = segment(text);
  if (!parts.some(p => !p.plain)) { body.innerHTML = '<div class="tr-wait">No Japanese words found.</div>'; return; }
  // the sentence again, cut into words, each with a short meaning underneath, in reading order
  body.innerHTML = `<div class="tr-flow">${parts.map((p, k) => p.plain
    ? `<span class="tr-p">${esc(p.text)}</span>`
    : `<button class="tr-c${p.grammar ? ' gr' : ''}${p.unknown ? ' unk' : ''}" data-k="${k}">
        <span class="j">${esc(p.text)}</span><span class="m">${esc(p.unknown ? '?' : short(p.gloss))}</span>
        ${p.why.length ? `<span class="t">${esc(p.why.join(' + '))}</span>` : ''}</button>`).join('')}</div>
    <div class="tr-detail"><div class="tr-wait">Tap a word for its full meaning.</div></div>`;
  // the line at the top marks the same word
  jpEl.innerHTML = parts.map((p, k) => p.plain ? esc(p.text) : `<span data-k="${k}">${esc(p.text)}</span>`).join('');
  const detail = body.querySelector('.tr-detail');
  const pickWord = k => {
    panel.querySelectorAll('[data-k]').forEach(el => el.classList.toggle('on', el.dataset.k === String(k)));
    const p = parts[k];
    if (p.unknown) { detail.innerHTML = `<div class="tr-w unk"><div class="w">${esc(p.text)}</div><div class="g">not in the dictionary</div></div>`; return; }
    const showBase = p.base && p.base !== p.text;
    const read = p.reading && p.reading !== p.base && p.reading !== p.text ? `<span class="r">${esc(p.reading)}</span>` : '';
    detail.innerHTML = `<div class="tr-w${p.grammar ? ' gr' : ''}">
      <div class="w">${esc(p.text)}${showBase ? '' : read}</div>
      <div class="g">${showBase ? `<span class="b">${esc(p.base)}</span>${read} ` : ''}${p.why.length ? `<span class="why">${esc(p.why.join(' + '))}</span>` : ''}
        <div>${esc(p.gloss.split('; ').slice(0, 3).join('; '))}</div>${p.alts?.length ? `<div class="alt">or: ${esc(p.alts.join(' · '))}</div>` : ''}</div></div>`;
  };
  panel.querySelectorAll('.tr-body [data-k], .tr-jp [data-k]').forEach(el => (el.onclick = () => pickWord(+el.dataset.k)));
}
// a few words of meaning to fit under a word: "to return, to come home; …" → "to return"
function short(g) {
  let s = g.split(';')[0].split(',')[0].replace(/\s*\([^)]*\)\s*/g, ' ').trim() || g.split(';')[0];
  return s.length > 18 ? s.slice(0, 17) + '…' : s;
}

// ---------- "Translate" button for selected text ----------
const selBtn = document.createElement('button');
selBtn.id = 'trSelBtn'; selBtn.className = 'pill'; selBtn.hidden = true; selBtn.textContent = '⇄ Translate selection';
document.body.appendChild(selBtn);
const ZONES = '#textView, #pages .tl, #ocrPanel .ocr-text, #trPanel .tr-jp';
function selectedText() {
  const sel = getSelection();
  if (!sel || sel.isCollapsed || !sel.rangeCount) return '';
  const n = sel.getRangeAt(0).commonAncestorContainer;
  const el = n.nodeType === 1 ? n : n.parentElement;
  if (!el?.closest(ZONES) && !el?.querySelector?.(ZONES)) return '';
  const t = sel.toString().trim();
  return JP.test(t) ? t : '';
}
document.addEventListener('selectionchange', () => { selBtn.hidden = !selectedText(); });
selBtn.addEventListener('pointerdown', e => e.preventDefault());   // keep the selection alive
selBtn.onclick = () => { const t = selectedText(); if (t) { open(t); getSelection().removeAllRanges(); selBtn.hidden = true; } };
