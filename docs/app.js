import { books, S, save, isFlagged, toggleFlag, dueList, isDue, review } from './store.js';
import { loadDict, loadStrokes, loadWords, wordsFor, info, metaLine, readingLine, strokePaths, easeKey } from './kanji.js';
import * as reader from './reader.js';
import * as tr from './translate.js';
import * as practice from './practice.js';
import { tadokuLevel } from './tadoku.js';
import * as fsrs from './fsrs.js';

export const BUILD = 23;
const INDEX_V = 2;
const $ = id => document.getElementById(id);
$('buildNo').textContent = $('buildNoLib').textContent = BUILD;

// ---------- navigation ----------
const TITLES = { library: 'Kanji Reader', reader: 'Reading', kanji: 'Kanji', detail: 'Kanji', study: 'Study', srs: 'SRS Study', practice: 'Practice' };
const NAV = { library: 1, reader: 1, kanji: 1, study: 1, srs: 1 };
let stack = ['library'];
function show(v, push = true) {
  if (push && stack[stack.length - 1] !== v) stack.push(v);
  if (NAV[v]) stack = [v];
  document.querySelectorAll('.view').forEach(x => x.classList.toggle('on', x.id === 'v-' + v));
  document.querySelectorAll('#nav button').forEach(b => b.classList.toggle('on', b.dataset.view === v));
  $('backBtn').hidden = stack.length < 2;
  $('title').textContent = v === 'reader' && reader.current() ? reader.current().name : TITLES[v];
  hidePopup();
  if (v !== 'reader') tr.hide();
  if (v === 'library') renderLibrary();
  if (v === 'kanji') renderKanji();
  if (v === 'study') renderStudy();
  if (v === 'srs') renderSrs();
  if (v !== 'practice') $('pGrade').hidden = true;
  if (v === 'reader' && !reader.current() && !opening) openLastBook();
}
$('backBtn').onclick = () => { stack.pop(); show(stack[stack.length - 1] || 'library', false); };
document.querySelectorAll('#nav button').forEach(b => (b.onclick = () => show(b.dataset.view)));

const toast = $('indexing');
function say(t, ms) { toast.textContent = t; toast.hidden = false; clearTimeout(toast._t); if (ms) toast._t = setTimeout(() => (toast.hidden = true), ms); }

// ---------- library ----------
// Several files at once (or a whole folder): every PDF / comic is its own book;
// pictures in the same folder become one book, pages in file-name order.
export function groupFiles(files) {
  const natural = (a, b) => a.localeCompare(b, undefined, { numeric: true });
  const isImg = x => /^image\//.test(x.type) || /\.(jpe?g|png|webp|gif|bmp|avif)$/i.test(x.name);
  const isBook = x => /\.(pdf|cbz|zip)$/i.test(x.name) || /pdf|zip/.test(x.type);
  const dirOf = x => (x.webkitRelativePath || '').split('/').slice(0, -1).join('/');
  const recs = [], picDirs = new Map();
  let skipped = 0;
  for (const f of [...files].sort((a, b) => natural(a.webkitRelativePath || a.name, b.webkitRelativePath || b.name))) {
    if (isImg(f)) { const d = dirOf(f); if (!picDirs.has(d)) picDirs.set(d, []); picDirs.get(d).push(f); }
    else if (isBook(f)) {
      const kind = /\.(cbz|zip)$/i.test(f.name) || /zip/.test(f.type) ? 'cbz' : 'pdf';
      recs.push({ id: f.name + ':' + f.size, kind, name: f.name.replace(/\.(pdf|cbz|zip)$/i, ''), size: f.size, blob: f, path: dirOf(f) });
    } else skipped++;
  }
  for (const [dir, imgs] of picDirs) {
    imgs.sort((a, b) => natural(a.name, b.name));
    const size = imgs.reduce((s, x) => s + x.size, 0);
    const base = imgs[0].name.replace(/\.[^.]+$/, '');
    const folder = dir.split('/').pop();
    recs.push({ id: `img:${dir ? dir + '/' : ''}${imgs[0].name}:${imgs.length}:${size}`, kind: 'images', blobs: imgs, size, path: dir,
      name: folder || (imgs.length > 1 ? `${base} (+${imgs.length - 1} pictures)` : base) });
  }
  recs.sort((a, b) => natural(a.name, b.name));
  return { recs, skipped };
}
async function addFiles(e) {
  const files = [...e.target.files]; e.target.value = '';
  if (!files.length) return;
  const { recs, skipped } = groupFiles(files);
  if (!recs.length) { say('Those files are not PDFs, comics or pictures.', 3000); return; }
  let i = 0;
  for (const rec of recs) {
    if (recs.length > 1) say(`Adding ${++i} of ${recs.length}…`);
    Object.assign(rec, { page: 1, added: Date.now(), counts: null });
    const old = await books.get(rec.id);
    if (old) Object.assign(rec, { page: old.page, counts: old.counts, added: old.added, opened: old.opened, text: old.text, ocr: old.ocr, pageText: old.pageText, indexV: old.indexV, textPages: old.textPages, textMode: old.textMode, level: old.level, thumb: old.thumb });
    try { await books.put(rec); }
    catch (err) { say(`Phone storage is full — added ${i - 1} of ${recs.length} books.`, 6000); renderLibrary(); return; }
  }
  if (recs.length === 1 && !skipped) return openBook(recs[0]);
  show('library');
  const s = skipped ? ` · skipped ${skipped} other file${skipped > 1 ? 's' : ''}` : '';
  say(`Added ${recs.length} book${recs.length > 1 ? 's' : ''}${s}. Tap one to open it.`, 5000);
}
$('fileInput').onchange = addFiles;
$('folderInput').onchange = addFiles;
// Level from the file name, else from its folders (nearest first): "Level 2", "Lv.2", "L2", "レベル２", "N5".
// Returns { key, label } — key sorts easy to hard: numbered levels, then N5…N1, then no level.
const START = { key: -1, label: 'Level Start' };
// book.level (set by hand) wins: 's', a number, 'n1'..'n5', or 'none'.
function fromCode(v) {
  if (v === 's') return START;
  if (/^n[1-5]$/.test(v)) return { key: 100 + (6 - v[1]), label: 'N' + v[1] };
  if (v === 'none') return { key: 999, label: 'No level' };
  return { key: +v, label: 'Level ' + +v };
}
export function levelOf(name, path = '', manual = null) {
  if (manual != null) return fromCode(String(manual));
  const t = tadokuLevel(name);
  if (t != null) return fromCode(t);
  const half = s => s.replace(/[０-９]/g, d => String.fromCharCode(d.charCodeAt(0) - 0xfee0));
  for (const s of [name, ...path.split('/').filter(Boolean).reverse()].map(half)) {
    if (/(?:level|lvl?|レベル|ﾚﾍﾞﾙ)[\s._:#-]*(?:start|スタート)/i.test(s)) return START;
    let m = s.match(/(?:level|lvl?|レベル|ﾚﾍﾞﾙ)[\s._:#-]*(\d{1,2})(?!\d)/i) || s.match(/(?:^|[^a-z0-9])l(\d)(?![0-9])/i);
    if (m) return { key: +m[1], label: 'Level ' + +m[1] };
    m = s.match(/(?:^|[^a-z0-9])(?:jlpt[\s_-]*)?n([1-5])(?![0-9a-z])/i);
    if (m) return { key: 100 + (6 - m[1]), label: 'N' + m[1] };
  }
  return { key: 999, label: 'No level' };
}
const LEVEL_CHOICES = [['s', 'Start'], ...[0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10].map(n => [String(n), 'Level ' + n]), ...[5, 4, 3, 2, 1].map(n => ['n' + n, 'N' + n]), ['none', 'No level']];
let thumbURLs = [];
async function renderLibrary() {
  const natural = (a, b) => a.localeCompare(b, undefined, { numeric: true });
  const all = (await books.all()).map(b => ({ b, lv: levelOf(b.name, b.path, b.level) }))
    .sort((x, y) => x.lv.key - y.lv.key || natural(x.b.name, y.b.name));
  $('libEmpty').hidden = all.length > 0;
  const ul = $('bookList'); ul.innerHTML = '';
  thumbURLs.forEach(u => URL.revokeObjectURL(u)); thumbURLs = [];
  S.libClosed ||= {};
  const sizes = {}; all.forEach(x => (sizes[x.lv.label] = (sizes[x.lv.label] || 0) + 1));
  let group = null, grid = null;
  const missing = [];
  for (const { b, lv } of all) {
    if (lv.label !== group) {
      group = lv.label;
      const h = document.createElement('li'); h.className = 'lvl';
      const closed = !!S.libClosed[group], g = group;
      h.innerHTML = `<span class="arrow">${closed ? '▸' : '▾'}</span><span class="grow"></span><span class="sub">${sizes[group]} book${sizes[group] > 1 ? 's' : ''}</span>`;
      h.querySelector('.grow').textContent = group;
      h.onclick = () => { S.libClosed[g] = !S.libClosed[g]; save(); renderLibrary(); };
      ul.appendChild(h);
      grid = document.createElement('li'); grid.className = 'covers';
      if (!closed) ul.appendChild(grid);
    }
    if (S.libClosed[group]) continue;
    const card = document.createElement('div'); card.className = 'card';
    const n = b.counts ? Object.keys(b.counts).length : null;
    const fl = b.counts ? Object.keys(b.counts).filter(isFlagged).length : 0;
    card.innerHTML = `<div class="cover"><span class="ph"></span></div><div class="name"></div><div class="sub">${n === null ? 'Not opened' : `p.${b.page} · ${fl} flagged`}</div><div class="row"><select class="lvlPick" title="Level"></select><button class="btn danger" title="Remove">✕</button></div>`;
    card.querySelector('.name').textContent = b.name;
    card.querySelector('.ph').textContent = b.name;
    const cover = card.querySelector('.cover');
    if (b.thumb instanceof Blob) setCover(cover, b.thumb);
    else if (!b.thumbFail) missing.push({ b, cover });
    cover.onclick = card.querySelector('.name').onclick = () => openBook(b);
    const pick = card.querySelector('.lvlPick');
    pick.innerHTML = '<option value="">Lv: auto</option>' + LEVEL_CHOICES.map(([v, l]) => `<option value="${v}">${l}</option>`).join('');
    pick.value = b.level ?? '';
    pick.onchange = async () => { if (pick.value) b.level = pick.value; else delete b.level; await books.put(b); renderLibrary(); };
    card.querySelector('.danger').onclick = async () => {
      if (!confirm(`Remove "${b.name}" from this phone? Your flagged kanji are kept.`)) return;
      if (reader.current()?.id === b.id) reader.close();
      await books.del(b.id); renderLibrary();
    };
    grid.appendChild(card);
  }
  makeThumbs(missing);
}
function setCover(cover, blob) {
  const u = URL.createObjectURL(blob); thumbURLs.push(u);
  cover.innerHTML = ''; const img = new Image(); img.src = u; img.alt = ''; cover.appendChild(img);
}
// Draw missing covers one at a time, in the background, and save them with the book.
let thumbRun = null;
async function makeThumbs(list) {
  const my = thumbRun = {};
  for (const { b, cover } of list) {
    if (thumbRun !== my) return;   // library was redrawn; the new pass takes over
    let blob = null;
    try { blob = await reader.makeThumb(b); } catch (err) { console.warn('cover', b.name, err); }
    const fresh = await books.get(b.id);
    if (!fresh) continue;
    if (blob) { fresh.thumb = b.thumb = blob; setCover(cover, blob); }
    else fresh.thumbFail = b.thumbFail = true;
    if (reader.current()?.id === b.id) Object.assign(reader.current(), { thumb: fresh.thumb, thumbFail: fresh.thumbFail });
    await books.put(fresh);
  }
}

let opening = false;
async function openBook(rec) {
  opening = true;
  show('reader');
  $('title').textContent = rec.name;
  say('Opening…');
  try { await reader.open(rec, onTap); }
  catch (err) { say('Could not open this file: ' + err.message, 5000); return; }
  finally { opening = false; }
  rec.opened = Date.now(); S.lastBook = rec.id; save();
  books.put(rec);
  // INDEX_V: bump to re-count every book once (2 = scans' invisible junk text no longer counted)
  if (!rec.counts || rec.text == null || rec.indexV !== INDEX_V) {
    Object.assign(rec, await reader.index((i, n) => say(`Finding kanji… page ${i} of ${n}`)), { indexV: INDEX_V });
    books.put(rec);
    const n = Object.keys(rec.counts).length;
    say(rec.textPages ? `${n} different kanji in this book. Tap any of them.`
      : 'These pages are pictures: the app reads their text as you go. Tap a speech bubble it missed.', 5000);
  } else toast.hidden = true;
}
async function openLastBook() {
  const b = S.lastBook && (await books.get(S.lastBook));
  if (b) openBook(b);
  else { $('pageInfo').textContent = 'Open a PDF from the Library'; }
}
let pageSaveT = null;
reader.setPageListener(b => { clearTimeout(pageSaveT); pageSaveT = setTimeout(() => books.put(b), 800); });
$('modeBtn').onclick = () => { hidePopup(); reader.toggleMode(); };
$('zoomIn').onclick = () => reader.zoom(1);
// text direction menu (check marks show this book's choice)
function renderDirMenu() {
  const d = reader.textDir();
  document.querySelectorAll('#dirMenu [data-orient]').forEach(b => b.classList.toggle('on', b.dataset.orient === d.orient));
  document.querySelectorAll('#dirMenu [data-order]').forEach(b => b.classList.toggle('on', b.dataset.order === d.order));
}
$('dirBtn').onclick = e => { e.stopPropagation(); hidePopup(); renderDirMenu(); $('dirMenu').hidden = !$('dirMenu').hidden; };
document.querySelectorAll('#dirMenu [data-orient], #dirMenu [data-order]').forEach(b => (b.onclick = e => {
  e.stopPropagation();
  const patch = b.dataset.orient ? { orient: b.dataset.orient } : { order: b.dataset.order };
  const d = reader.textDir();
  if ((patch.orient ?? d.orient) === d.orient && (patch.order ?? d.order) === d.order) return;
  reader.setTextDir(patch); renderDirMenu();
}));
document.addEventListener('click', e => { if (!e.target.closest('#dirMenu')) $('dirMenu').hidden = true; });
$('zoomOut').onclick = () => reader.zoom(-1);

// ---------- tap popup ----------
let popCh = null, popCtx = '';
function onTap(ch, ctx) {
  if (!ch) return hidePopup();
  const i = info(ch); if (!i) return hidePopup();
  popCh = ch; popCtx = ctx || '';
  $('popChar').textContent = ch;
  $('popMeaning').textContent = i.meanings.slice(0, 4).join(', ') || '—';
  $('popRead').textContent = readingLine(i);
  setFlagBtn($('popFlag'), ch);
  $('popSent').hidden = !popCtx;
  $('popup').hidden = false;
}
function hidePopup() { $('popup').hidden = true; if (popCh) reader.clearTap(); popCh = null; }
function setFlagBtn(btn, ch) { btn.textContent = isFlagged(ch) ? '★ Flagged' : '☆ Flag to learn'; btn.classList.toggle('primary', !isFlagged(ch)); }
$('popFlag').onclick = () => { toggleFlag(popCh, popCtx, reader.current()?.name); setFlagBtn($('popFlag'), popCh); reader.refreshMarks(); };
$('popMore').onclick = () => { const c = popCh, x = popCtx; hidePopup(); openDetail(c, x); };
$('popSent').onclick = () => { const x = popCtx; hidePopup(); tr.open(x); };

// ---------- kanji list ----------
let tab = 'flagged', sort = 'count';
document.querySelectorAll('.tab').forEach(b => (b.onclick = () => { tab = b.dataset.tab; renderKanji(); }));
document.querySelectorAll('[data-sort]').forEach(b => (b.onclick = () => { sort = b.dataset.sort; renderKanji(); }));
function renderKanji() {
  document.querySelectorAll('.tab').forEach(b => b.classList.toggle('on', b.dataset.tab === tab));
  document.querySelectorAll('[data-sort]').forEach(b => b.classList.toggle('on', b.dataset.sort === sort));
  $('kanjiSort').hidden = tab !== 'book';
  const book = reader.current();
  let list, counts = book?.counts || {};
  if (tab === 'flagged') {
    list = Object.keys(S.flags).sort((a, b) => S.flags[b].added - S.flags[a].added);
    $('kanjiEmpty').textContent = list.length ? '' : 'Nothing flagged yet. Tap a kanji while reading and press Flag.';
  } else {
    list = Object.keys(counts);
    list.sort(sort === 'count' ? (a, b) => counts[b] - counts[a] : (a, b) => easeKey(info(a)) - easeKey(info(b)));
    $('kanjiEmpty').textContent = book ? (list.length ? `${list.length} kanji in "${book.name}"` : 'No kanji found.') : 'Open a book first.';
  }
  const g = $('kanjiGrid'); g.innerHTML = '';
  for (const ch of list) {
    const b = document.createElement('button');
    b.className = 'cell' + (isFlagged(ch) ? ' flagged' : '');
    b.innerHTML = `${isDue(ch) ? '<span class="due"></span>' : ''}${ch}<small>${tab === 'book' ? '×' + counts[ch] : (info(ch)?.meanings[0] || '').slice(0, 10)}</small>`;
    b.onclick = () => openDetail(ch, S.flags[ch]?.ctx);
    g.appendChild(b);
  }
}

// ---------- detail ----------
let detCh = null;
function ctxHtml(ctx, ch, hide) {
  const e = s => s.replace(/[&<>]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' }[c]));
  return ctx ? e(ctx).split(ch).join(hide ? '<b>＿</b>' : `<b>${ch}</b>`) : '';
}
async function openDetail(ch, ctx) {
  detCh = ch;
  const i = info(ch);
  $('dChar').textContent = ch;
  $('dMeaning').textContent = i.meanings.join(', ') || '—';
  $('dMeta').textContent = metaLine(i);
  $('dOn').textContent = i.on.join('、 ') || '—';
  $('dKun').textContent = i.kun.join('、 ') || '—';
  $('dCtx').innerHTML = ctxHtml(ctx || S.flags[ch]?.ctx, ch);
  setFlagBtn($('dFlag'), ch);
  show('detail');
  $('title').textContent = ch + ' — ' + (i.meanings[0] || '');
  $('dWords').innerHTML = '<p class="hint">Loading words…</p>'; $('dMoreWords').hidden = true;
  await loadWords();
  if (detCh === ch) renderWords(ch, WORDS_SHOWN);
  await loadStrokes();
  if (detCh === ch) practice.animateInto($('dSvg'), strokePaths(ch));
  $('dPractice').disabled = !strokePaths(ch);
}
const WORDS_SHOWN = 8;
function renderWords(ch, limit) {
  const all = wordsFor(ch, reader.current()?.text || '');
  const e = s => s.replace(/[&<>]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' }[c]));
  $('dWords').innerHTML = all.length ? all.slice(0, limit).map(w => `
    <div class="word">
      <div class="w-top"><span class="w-jp">${e(w.word).split(ch).join(`<b>${ch}</b>`)}</span>
        <span class="w-read">${e(w.reading)}</span>${w.inBook ? `<span class="w-book">in this book ×${w.inBook}</span>` : ''}</div>
      <div class="w-def">${e(w.def)}</div>
    </div>`).join('') : '<p class="hint">No common words found for this kanji.</p>';
  const more = all.length - limit;
  $('dMoreWords').hidden = more <= 0;
  $('dMoreWords').textContent = `Show ${Math.min(more, 20)} more words`;
  $('dMoreWords').onclick = () => renderWords(ch, limit + 20);
}
$('dReplay').onclick =() => practice.animateInto($('dSvg'), strokePaths(detCh));
$('dFlag').onclick = () => { toggleFlag(detCh, $('dCtx').textContent, reader.current()?.name); setFlagBtn($('dFlag'), detCh); reader.refreshMarks(); };
$('dPractice').onclick = () => startSession([detCh], 'one');

// ---------- study ----------
function renderStudy() {
  const due = dueList();
  const total = Object.keys(S.flags).length;
  $('sDue').textContent = due.length;
  $('sStart').disabled = !due.length;
  $('sAll').disabled = !total;
  $('sInfo').textContent = total ? `${total} flagged kanji in total.` : 'Flag kanji while you read, then practise them here.';
  renderStoryBooks();
}
$('sNoTrace').checked = !!S.noTrace;
$('sNoTrace').onchange = e => { S.noTrace = e.target.checked; save(); };
$('sStart').onclick = () => startSession(dueList(), 'due');
$('sAll').onclick = () => startSession(Object.keys(S.flags).sort(() => Math.random() - 0.5), 'all');

// ---------- practice by story ----------
S.storyScope ||= 'flagged';
S.storyPos ||= {};
document.querySelectorAll('[data-scope]').forEach(b => (b.onclick = () => { S.storyScope = b.dataset.scope; save(); renderStoryBooks(); }));

// Sentences of the book, in reading order
// (drops English-heavy bits like a reader's "how to read" page, and cuts very long runs down to the part around the kanji later)
function sentences(text) {
  return (text.match(/[^。！？!?\n]*(?:[。！？!?]+[」』）)]*|\n|$)/g) || []).map(s => s.trim())
    .filter(s => s && (s.match(/[A-Za-z]/g) || []).length <= s.length * 0.2);
}
function around(s, ch, n) {
  if (s.length <= n * 2) return s;
  const i = Math.max(0, s.indexOf(ch));
  const a = Math.max(0, i - n), b = Math.min(s.length, i + n);
  return (a > 0 ? '…' : '') + s.slice(a, b) + (b < s.length ? '…' : '');
}
const tail = (s, n) => (s.length > n ? '…' + s.slice(-n) : s);
// One card per sentence that has a kanji to practise; blanks one kanji per sentence.
function storyItems(rec, scope) {
  const out = [], used = {};
  const ss = sentences(rec.text || '');
  ss.forEach((s, k) => {
    const ks = [...new Set([...s].filter(c => info(c) && strokePaths(c)))];
    const pool = scope === 'flagged' ? ks.filter(isFlagged) : ks;
    if (!pool.length) return;
    // prefer flagged kanji, then whichever has come up least so far (keeps it varied)
    pool.sort((a, b) => isFlagged(b) - isFlagged(a) || (used[a] || 0) - (used[b] || 0));
    const ch = pool[0];
    used[ch] = (used[ch] || 0) + 1;
    out.push({ ch, ctx: around(s, ch, 35), prev: tail(ss[k - 1] || '', 40) });
  });
  return out;
}
function drillItems(rec, scope) {
  const counts = rec.counts || {};
  return Object.keys(counts).filter(c => scope === 'all' || isFlagged(c)).sort((a, b) => counts[b] - counts[a])
    .map(ch => ({ ch, ctx: S.flags[ch]?.ctx || '' }));
}
async function renderStoryBooks() {
  const scope = S.storyScope;
  document.querySelectorAll('[data-scope]').forEach(b => b.classList.toggle('on', b.dataset.scope === scope));
  await loadStrokes();
  const all = (await books.all()).sort((a, b) => (b.opened || b.added) - (a.opened || a.added));
  const box = $('sBooks'); box.innerHTML = '';
  if (!all.length) { box.innerHTML = '<p class="hint">Open a book in the Library first.</p>'; return; }
  for (const rec of all) {
    const el = document.createElement('div'); el.className = 'book-card';
    const name = document.createElement('div'); name.className = 'name'; name.textContent = rec.name;
    el.appendChild(name);
    if (rec.text == null) {
      el.insertAdjacentHTML('beforeend', '<div class="sub">Open this book once in the reader to practise it.</div>');
      box.appendChild(el); continue;
    }
    const drill = drillItems(rec, scope), story = storyItems(rec, scope);
    const every = drillItems(rec, 'all').filter(x => strokePaths(x.ch));
    const key = rec.id + '|' + scope, pos = S.storyPos[key] || 0;
    el.insertAdjacentHTML('beforeend', `<div class="sub">${drill.length} kanji · ${story.length} sentences to fill in</div>
      <div class="row"><button class="btn b-drill">Drill kanji</button>
      <button class="btn primary b-story">${pos > 0 && pos < story.length ? `Continue story (${pos + 1}/${story.length})` : 'Fill in the story'}</button></div>
      <div class="row"><button class="btn b-every">Drill all kanji (${every.length})</button></div>
      ${pos > 0 && pos < story.length ? '<button class="pill b-restart">Start story from the beginning</button>' : ''}`);
    // with "All in the book" on, plain Drill kanji is the same list — show just the one button
    if (scope === 'all') el.querySelector('.b-drill').style.display = 'none';
    el.querySelector('.b-every').disabled = !every.length;
    el.querySelector('.b-every').onclick = () => startSession(every, 'drill');
    el.querySelector('.b-drill').disabled = !drill.length;
    el.querySelector('.b-story').disabled = !story.length;
    el.querySelector('.b-drill').onclick = () => startSession(drill, 'drill');
    el.querySelector('.b-story').onclick = () => startSession(story, 'story', { key, pos: pos < story.length ? pos : 0, name: rec.name });
    const rs = el.querySelector('.b-restart');
    if (rs) rs.onclick = () => { S.storyPos[key] = 0; save(); renderStoryBooks(); };
    box.appendChild(el);
  }
}

// ---------- practice session ----------
let session = null; // { items: [{ch, ctx, prev}], pos, kind, key }
async function startSession(items, kind, opts = {}) {
  await loadStrokes();
  items = items.map(x => (typeof x === 'string' ? { ch: x, ctx: S.flags[x]?.ctx || '' } : x)).filter(x => strokePaths(x.ch));
  if (!items.length) { say('No kanji to practise here.', 3000); return; }
  session = { items, pos: opts.pos || 0, kind, key: opts.key, name: opts.name };
  show('practice');
  nextCard(true);
}
function endSession(msg) {
  say(msg, 3000);
  stack.pop(); show(stack[stack.length - 1] || 'study', false);
}
function nextCard(first) {
  if (!first) session.pos++;
  if (session.kind === 'story') { S.storyPos[session.key] = session.pos; save(); }
  if (session.pos >= session.items.length) {
    if (session.kind === 'story') { S.storyPos[session.key] = 0; save(); return endSession(`You finished "${session.name}"!`); }
    return endSession(`Session done — ${session.items.length} kanji practised.`);
  }
  const f = S.flags[session.items[session.pos].ch];
  session.mode = !S.noTrace && (!f || f.reps === 0 || f.box === 0) ? 'trace' : 'recall';
  runCard();
}
function runCard() {
  const it = session.items[session.pos], ch = it.ch, i = info(ch), mode = session.mode, story = session.kind === 'story', srs = session.kind === 'srs';
  $('pGrade').hidden = true;
  $('pProgress').textContent = srs ? srsProgress() : story ? `${session.name} · sentence ${session.pos + 1} of ${session.items.length}` : `${session.pos + 1} of ${session.items.length}`;
  $('pMeaning').textContent = i.meanings.slice(0, 3).join(', ');
  $('pReading').textContent = readingLine(i);
  const e = s => s.replace(/[&<>]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' }[c]));
  $('pCtx').innerHTML = (story && it.prev ? `<div class="prev">${e(it.prev)}</div>` : '') + ctxHtml(it.ctx, ch, mode === 'recall' || story || srs);
  $('pCtx').classList.toggle('story', story);
  $('pMode').textContent = mode === 'trace' ? `Trace  ${ch}` : 'From memory';
  // in a story, a new kanji is traced once and the story moves on; elsewhere, trace is followed by a from-memory pass
  $('pNext').textContent = story ? 'Next sentence ›' : mode === 'trace' ? 'Now from memory ›' : 'Next ›';
  practice.start(strokePaths(ch), mode, res => {
    if (srs) { if (res.mode === 'recall') srsShowGrades(ch, res); return; }
    if (res.mode === 'recall' && S.flags[ch]) review(ch, res.mistakes, res.usedHelp);
  });
}
$('pHint').onclick = () => practice.hint();
$('pReveal').onclick = () => practice.reveal();
$('pRestart').onclick = () => practice.restart();
$('pAgain').onclick = () => runCard();
$('pNext').onclick = () => {
  if (session.mode === 'trace' && session.kind !== 'story') { session.mode = 'recall'; runCard(); }
  else if (session.kind === 'srs') srsNext();
  else nextCard();
};

// ---------- SRS study (FSRS) ----------
// One card per kanji, shared by every book: learning 人 in one book counts in the others too.
// A book's deck = its kanji that have stroke data, most-used first. New cards are traced, then drawn from memory;
// only the from-memory drawing is graded. The drawing suggests a grade; any of the four can be tapped.
S.fsrs ||= {};
S.fsrsNew ||= { day: '', books: {} };
S.srsPerDay ||= 10;
const PER_DAY = [5, 10, 20, 30];
const LEARN_AHEAD = 20 * 60e3;   // like Anki: with nothing else left, show learning cards due in the next 20 min
function newToday(bookId) {
  const k = fsrs.dayKey(Date.now());
  if (S.fsrsNew.day !== k) { S.fsrsNew = { day: k, books: {} }; save(); }
  return S.fsrsNew.books[bookId] || 0;
}
function deckOf(rec) { return drillItems(rec, 'all').map(x => x.ch).filter(ch => strokePaths(ch)); }
function deckStats(chars, bookId, now = Date.now()) {
  let due = 0, learned = 0, unseen = 0, next = Infinity;
  for (const ch of chars) {
    const c = S.fsrs[ch];
    if (!c) { unseen++; continue; }
    if (c.st === 2) learned++;
    if (c.due <= now) due++; else next = Math.min(next, c.due);
  }
  return { due, learned, unseen, next, newLeft: Math.min(unseen, Math.max(0, S.srsPerDay - newToday(bookId))) };
}
function whenText(t) {
  const m = Math.round((t - Date.now()) / 60e3);
  if (m < 60) return `in ${Math.max(1, m)} min`;
  if (m < 24 * 60) return `in ${Math.round(m / 60)} h`;
  const d = Math.round((fsrs.dayStart(t) - fsrs.dayStart(Date.now())) / 864e5);
  return d <= 1 ? 'tomorrow' : `in ${d} days`;
}
async function renderSrs() {
  const pd = $('srsPerDay'); pd.innerHTML = '';
  for (const n of PER_DAY) {
    const b = document.createElement('button'); b.className = 'pill' + (S.srsPerDay === n ? ' on' : ''); b.textContent = n;
    b.onclick = () => { S.srsPerDay = n; save(); renderSrs(); };
    pd.appendChild(b);
  }
  await loadStrokes();
  const natural = (a, b) => a.localeCompare(b, undefined, { numeric: true });
  const all = (await books.all()).map(b => ({ b, lv: levelOf(b.name, b.path, b.level) }))
    .sort((x, y) => x.lv.key - y.lv.key || natural(x.b.name, y.b.name));
  const box = $('srsBooks'); box.innerHTML = '';
  if (!all.length) { box.innerHTML = '<p class="hint">Add a book in the Library first.</p>'; return; }
  for (const { b: rec, lv } of all) {
    const el = document.createElement('div'); el.className = 'book-card';
    el.innerHTML = '<div class="name"></div>';
    el.querySelector('.name').textContent = rec.name;
    if (rec.text == null) {
      el.insertAdjacentHTML('beforeend', `<div class="sub">${lv.label} · open this book once in the reader to study it.</div>`);
      box.appendChild(el); continue;
    }
    const deck = deckOf(rec), st = deckStats(deck, rec.id), todo = st.due + st.newLeft;
    if (!deck.length) {
      el.insertAdjacentHTML('beforeend', `<div class="sub">${lv.label} · no kanji found in this book yet.</div>`);
      box.appendChild(el); continue;
    }
    el.insertAdjacentHTML('beforeend', `<div class="sub">${lv.label} · ${deck.length} kanji</div>
      <div class="srs-counts"><span class="c-due"><b>${st.due}</b> due</span><span class="c-new"><b>${st.newLeft}</b> new</span>
      <span class="c-learned">${st.learned} learned · ${st.unseen} not started</span></div>
      <div class="row"><button class="btn primary b-go">${todo ? `Study (${todo})` : 'Nothing to study now'}</button></div>
      ${!todo && st.next < Infinity ? `<div class="sub">Next card due ${whenText(st.next)}.</div>` : ''}
      ${!todo && st.next === Infinity && st.unseen ? '<div class="sub">New kanji for today are done — more tomorrow.</div>' : ''}`);
    el.querySelector('.b-go').disabled = !todo;
    el.querySelector('.b-go').onclick = () => startSrs(rec);
    box.appendChild(el);
  }
}
async function startSrs(rec) {
  await loadStrokes();
  const deck = deckOf(rec), now = Date.now();
  // a sentence from the book for each kanji (its first appearance), shown with the kanji blanked
  const ctx = {};
  for (const s of sentences(rec.text || '')) for (const c of new Set(s)) if (!ctx[c]) ctx[c] = around(s, c, 35);
  const reviews = deck.filter(ch => S.fsrs[ch] && S.fsrs[ch].due <= now).sort((a, b) => S.fsrs[a].due - S.fsrs[b].due);
  const news = deck.filter(ch => !S.fsrs[ch]);
  session = { kind: 'srs', rec, name: rec.name, deck, ctx, reviews, news, done: 0, items: [], pos: 0 };
  show('practice');
  srsNext();
}
function srsPick() {
  const now = Date.now(), ss = session;
  const learning = ss.deck.filter(ch => { const c = S.fsrs[ch]; return c && (c.st === 1 || c.st === 3); })
    .sort((a, b) => S.fsrs[a].due - S.fsrs[b].due);
  if (learning.length && S.fsrs[learning[0]].due <= now) return learning[0];
  while (ss.reviews.length) { const ch = ss.reviews.shift(); if (S.fsrs[ch]?.due <= now) return ch; }
  if (ss.news.length && newToday(ss.rec.id) < S.srsPerDay) return ss.news.shift();
  if (learning.length && S.fsrs[learning[0]].due <= now + LEARN_AHEAD) return learning[0];
  return null;
}
function srsNext() {
  const ch = srsPick();
  if (!ch) {
    const st = deckStats(session.deck, session.rec.id);
    return endSession(`Done — ${session.done} card${session.done === 1 ? '' : 's'} reviewed.` + (st.next < Infinity ? ` Next due ${whenText(st.next)}.` : ''));
  }
  const c = S.fsrs[ch];
  session.items = [{ ch, ctx: session.ctx[ch] || '' }]; session.pos = 0;
  session.mode = !S.noTrace && (!c || c.g === 1) ? 'trace' : 'recall';
  runCard();
}
function srsProgress() {
  const st = deckStats(session.deck, session.rec.id);
  const learning = session.deck.filter(ch => { const c = S.fsrs[ch]; return c && (c.st === 1 || c.st === 3); }).length;
  return `${session.name} · ${st.due} due · ${st.newLeft} new · ${learning} learning`;
}
function srsShowGrades(ch, res) {
  const c = S.fsrs[ch] || fsrs.newCard(), p = fsrs.preview(c), sug = fsrs.gradeFromDrawing(res);
  $('pDone').hidden = true; $('pGrade').hidden = false;
  const why = res.revealed ? 'You used Show me' : res.mistakes >= 3 ? `${res.mistakes} strokes needed another try`
    : res.hinted ? 'You used a hint' : res.mistakes ? `${res.mistakes} stroke${res.mistakes > 1 ? 's' : ''} needed another try` : 'Clean drawing';
  $('pGradeNote').textContent = `${why} — suggested: ${['', 'Again', 'Hard', 'Good', 'Easy'][sug]}`;
  document.querySelectorAll('#pGrade .g-btn').forEach(b => {
    const g = +b.dataset.g;
    b.classList.toggle('primary', g === sug);
    b.querySelector('small').textContent = fsrs.ivlText(p[g].ivl);
    b.onclick = () => {
      const wasNew = !S.fsrs[ch];
      S.fsrs[ch] = fsrs.grade(c, g);
      if (wasNew) { newToday(session.rec.id); S.fsrsNew.books[session.rec.id] = (S.fsrsNew.books[session.rec.id] || 0) + 1; }
      session.done++; save();
      $('pGrade').hidden = true;
      srsNext();
    };
  });
}

// ---------- Anki export ----------
$('exportAnki').onclick = e => {
  e.preventDefault();
  const rows = Object.entries(S.flags).map(([ch, f]) => {
    const i = info(ch);
    const back = [i.meanings.join(', '), 'on: ' + i.on.join('、'), 'kun: ' + i.kun.join('、'), f.ctx].filter(Boolean).join('<br>');
    return `${ch}\t${back.replace(/\t|\n/g, ' ')}`;
  });
  if (!rows.length) { say('Nothing flagged yet.', 2500); return; }
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob(['#separator:tab\n#html:true\n' + rows.join('\n') + '\n'], { type: 'text/plain' }));
  a.download = 'kanji_flagged.txt'; a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 5000);
};

// ---------- install button (shown when Chrome says the app can be installed) ----------
let installEvt = null;
window.addEventListener('beforeinstallprompt', e => { e.preventDefault(); installEvt = e; $('installBtn').hidden = false; });
window.addEventListener('appinstalled', () => { installEvt = null; $('installBtn').hidden = true; say('Installed — open it from your home screen.', 4000); });
$('installBtn').onclick = async () => {
  if (!installEvt) return;
  installEvt.prompt();
  await installEvt.userChoice.catch(() => {});
  installEvt = null; $('installBtn').hidden = true;
};

// ---------- boot ----------
(async () => {
  await loadDict();
  show('library');
  loadStrokes(); // warm up in background
  if ('serviceWorker' in navigator && location.protocol === 'https:') {
    // New build: as soon as the new version takes over, reload once so it shows straight away
    // (before, phones needed two full restarts to see a new build).
    const hadOld = !!navigator.serviceWorker.controller;
    let reloaded = false;
    navigator.serviceWorker.addEventListener('controllerchange', () => {
      if (hadOld && !reloaded) { reloaded = true; location.reload(); }
    });
    const reg = await navigator.serviceWorker.register('sw.js');
    // the app usually comes back from the background rather than restarting: check for a new build then too
    document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') reg.update().catch(() => {}); });
  }
})();
