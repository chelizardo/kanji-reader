// Reader: page view (tap a character) and text view (reflowed, large type).
// Sources: PDFs with text, scanned PDFs, CBZ/ZIP comics, and image files.
// Pages without text are read with text recognition (ocr.js): tap a speech bubble or drag a box.
import * as pdfjsLib from './lib/pdfjs/pdf.min.mjs';
import { isKanji } from './kanji.js';
import { isFlagged, S, save } from './store.js';
import * as ocr from './ocr.js';
import * as tr from './translate.js';

pdfjsLib.GlobalWorkerOptions.workerSrc = './lib/pdfjs/pdf.worker.min.mjs';

const $ = id => document.getElementById(id);
const pagesEl = $('pages'), textEl = $('textView'), readerView = $('v-reader');

let src = null, book = null, onTap = null;
let pageEls = [], pageData = [];   // pageData[i] = { boxes, str, lines, w, h } once extracted
let observer = null, rendered = new Set(), renderGen = 0;
let tapMark = null;                // { page, box }

export const current = () => book;
export const _pageData = () => pageData; // for testing
export const _src = () => src;           // for testing

// ---------- sources ----------
// Scanned books often carry an invisible text layer made by someone's text reader, usually garbled
// (Che's Yotsubato). It is drawn in render mode 3 (invisible); real text never is. Look at the first
// pages that have text: if all of their text is invisible, the book is a scan.
async function isScan(doc) {
  const { OPS } = pdfjsLib, SHOW = new Set([OPS.showText, OPS.showSpacedText, OPS.nextLineShowText, OPS.nextLineSetSpacingShowText]);
  let checked = 0;
  for (let p = 1; p <= doc.numPages && checked < 4 && p <= 12; p++) {
    const page = await doc.getPage(p);
    if (!(await page.getTextContent()).items.some(it => it.str.trim())) continue;
    const ops = await page.getOperatorList();
    let mode = 0, visible = 0, hidden = 0;
    const stack = [];
    ops.fnArray.forEach((fn, k) => {
      if (fn === OPS.save) stack.push(mode);
      else if (fn === OPS.restore) mode = stack.pop() ?? 0;
      else if (fn === OPS.setTextRenderingMode) mode = ops.argsArray[k][0];
      else if (SHOW.has(fn)) { if (mode === 3 || mode === 7) hidden++; else visible++; }
    });
    if (visible) return false;
    if (hidden) checked++;
  }
  return checked > 0;
}

async function pdfSource(blob) {
  let scanP = null;
  const data = new Uint8Array(await blob.arrayBuffer());
  const doc = await pdfjsLib.getDocument({
    data, cMapUrl: './lib/pdfjs/cmaps/', cMapPacked: true, standardFontDataUrl: './lib/pdfjs/standard_fonts/',
  }).promise;
  return {
    n: doc.numPages,
    async size(i) { const v = (await doc.getPage(i + 1)).getViewport({ scale: 1 }); return { w: v.width, h: v.height }; },
    async render(i, cv, scale) {
      const page = await doc.getPage(i + 1), vp = page.getViewport({ scale });
      cv.width = Math.floor(vp.width); cv.height = Math.floor(vp.height);
      await page.render({ canvasContext: cv.getContext('2d'), viewport: vp }).promise;
    },
    async crop(i, r, scale) {   // render just a region, sharply, for text recognition
      const page = await doc.getPage(i + 1);
      const vp = page.getViewport({ scale, offsetX: -r.x * scale, offsetY: -r.y * scale });
      const cv = document.createElement('canvas');
      cv.width = Math.ceil(r.w * scale); cv.height = Math.ceil(r.h * scale);
      await page.render({ canvasContext: cv.getContext('2d'), viewport: vp }).promise;
      return cv;
    },
    async text(i) {
      // a scan whose only text is an invisible layer (often junk): treat its pages as pictures
      scanP ||= isScan(doc);
      if (await scanP) { const v = (await doc.getPage(i + 1)).getViewport({ scale: 1 }); return { boxes: [], str: '', lines: [], w: v.width, h: v.height }; }
      return extractPdf(doc, i);
    },
    destroy() { doc.destroy(); },
  };
}

const IMG_RE = /\.(jpe?g|png|webp|gif|bmp|avif)$/i;
const MIME = { jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', webp: 'image/webp', gif: 'image/gif', bmp: 'image/bmp', avif: 'image/avif' };
const natural = (a, b) => a.localeCompare(b, undefined, { numeric: true, sensitivity: 'base' });

// What a file really is, from its first bytes (comic files often have odd or missing extensions).
export function sniff(u) {
  const at = (o, ...b) => b.every((x, k) => u[o + k] === x);
  const ascii = (o, s) => [...s].every((c, k) => u[o + k] === c.charCodeAt(0));
  if (u.length < 12) return null;
  if (at(0, 0xff, 0xd8, 0xff)) return 'image/jpeg';
  if (at(0, 0x89, 0x50, 0x4e, 0x47)) return 'image/png';
  if (ascii(0, 'GIF8')) return 'image/gif';
  if (ascii(0, 'RIFF') && ascii(8, 'WEBP')) return 'image/webp';
  if (ascii(0, 'BM')) return 'image/bmp';
  if (ascii(4, 'ftypavi')) return 'image/avif';
  if (at(0, 0x50, 0x4b, 0x03, 0x04)) return 'zip';
  if (ascii(0, 'Rar!')) return 'rar';
  if (ascii(0, '7z')) return '7z';
  if (ascii(0, '%PDF')) return 'pdf';
  return null;
}
const unzipBytes = async bytes => {
  const { unzip } = await import('./lib/fflate/fflate.mjs');
  return new Promise((res, rej) => unzip(bytes, (err, f) => (err ? rej(err) : res(f))));
};
export async function unzipImages(blob) {
  const bytes = new Uint8Array(await blob.arrayBuffer());
  const top = sniff(bytes);
  if (top === 'rar') throw new Error('this comic is a RAR file (CBR) renamed to .cbz — the app can only read ZIP comics');
  if (top === '7z') throw new Error('this comic is a 7-Zip file (CB7) — the app can only read ZIP comics');
  if (top === 'pdf') throw new Error('this file is really a PDF — rename it to .pdf and add it again');
  const pages = [], other = {};
  const walk = async (bytes, prefix, depth) => {
    const files = await unzipBytes(bytes);
    for (const n of Object.keys(files)) {
      const u = files[n];
      if (!u.length || /(^|\/)__MACOSX\//.test(n)) continue;
      const kind = sniff(u);
      if (kind?.startsWith('image/')) pages.push({ name: prefix + n, blob: new Blob([u], { type: kind }) });
      else if (kind === 'zip' && depth < 3) await walk(u, prefix + n + '/', depth + 1);   // comic inside the comic
      else if (!n.endsWith('/')) { const ext = (n.match(/\.([^./]+)$/)?.[1] || kind || 'no type').toLowerCase(); other[ext] = (other[ext] || 0) + 1; }
    }
  };
  await walk(bytes, '', 0);
  if (!pages.length) {
    const found = Object.entries(other).map(([e, c]) => `${c} .${e}`).join(', ');
    throw new Error(found ? `no pictures inside — it holds ${found}` : 'the comic is empty');
  }
  return pages.sort((a, b) => natural(a.name, b.name)).map(p => p.blob);
}

function imageSource(blobs) {
  const bitmaps = new Map();
  const bmp = async i => { if (!bitmaps.has(i)) bitmaps.set(i, await createImageBitmap(blobs[i])); return bitmaps.get(i); };
  return {
    n: blobs.length, images: true,
    async size(i) { const b = await bmp(i); return { w: b.width, h: b.height }; },
    async render(i, cv, scale) {
      const b = await bmp(i);
      cv.width = Math.floor(b.width * scale); cv.height = Math.floor(b.height * scale);
      const g = cv.getContext('2d'); g.imageSmoothingQuality = 'high';
      g.drawImage(b, 0, 0, cv.width, cv.height);
    },
    async crop(i, r, scale) {
      const b = await bmp(i), cv = document.createElement('canvas');
      cv.width = Math.ceil(r.w * scale); cv.height = Math.ceil(r.h * scale);
      const g = cv.getContext('2d'); g.imageSmoothingQuality = 'high';
      g.drawImage(b, r.x, r.y, r.w, r.h, 0, 0, cv.width, cv.height);
      return cv;
    },
    async text(i) { const s = await this.size(i); return { boxes: [], str: '', lines: [], w: s.w, h: s.h }; },
    release(i) { bitmaps.get(i)?.close?.(); bitmaps.delete(i); },
    destroy() { bitmaps.forEach(b => b.close?.()); bitmaps.clear(); },
  };
}

// Small cover picture (first page) for the Library, as a JPEG about 240 px wide.
export async function makeThumb(rec) {
  const W = 240;
  const s = rec.kind === 'cbz' ? imageSource((await unzipImages(rec.blob)).slice(0, 1))
    : rec.kind === 'images' ? imageSource(rec.blobs.slice(0, 1)) : await pdfSource(rec.blob);
  try {
    const { w } = await s.size(0);
    const full = document.createElement('canvas');
    await s.render(0, full, W / w);
    return await new Promise(r => full.toBlob(r, 'image/jpeg', 0.8));
  } finally { s.destroy(); }
}

export async function open(rec, tapHandler) {
  close();
  book = rec; onTap = tapHandler;
  if (rec.kind === 'cbz') src = imageSource(await unzipImages(rec.blob));
  else if (rec.kind === 'images') src = imageSource(rec.blobs);
  else src = await pdfSource(rec.blob);
  if (!src.n) throw new Error('no pages found');
  book.ocr ||= {};
  pageData = new Array(src.n);
  await layoutPages();
  // view is per book: every book opens on its pictures unless Text view was chosen for that book
  S.textMode = !!rec.textMode;
  if (S.textMode) await showText(); else showPages();
  const start = Math.min(rec.page || 1, src.n);
  requestAnimationFrame(() => scrollToPage(start));
  return src.n;
}

export function close() {
  renderGen++;
  observer?.disconnect(); observer = null;
  rendered.clear(); pageEls = []; pageData = [];
  pagesEl.innerHTML = ''; textEl.innerHTML = ''; tapMark = null;
  ocr.hidePanel(); tr.hide(); readQueue.length = 0; getSelection().removeAllRanges();
  src?.destroy(); src = null; book = null;
}

// ---------- text ----------
async function extractPdf(doc, i) {
  const page = await doc.getPage(i + 1);
  const vp = page.getViewport({ scale: 1 });
  const tc = await page.getTextContent();
  const items = tc.items.filter(it => it.str);
  // Font heights, to separate furigana (small) from body text
  // (median by character, so many tiny furigana snippets don't outvote the body text)
  const hs = items.flatMap(it => Array([...it.str].length).fill(Math.hypot(it.transform[2], it.transform[3]))).sort((a, b) => a - b);
  const median = hs.length ? hs[hs.length >> 1] : 10;
  const boxes = [];   // char boxes in PDF points (top-left origin)
  let str = '';       // body text of the page (no furigana), for context sentences
  const lines = [];   // for text view
  let line = '';
  for (const it of items) {
    const t = pdfjsLib.Util.transform(vp.transform, it.transform);
    const fh = Math.hypot(t[2], t[3]);
    const small = fh < median * 0.62;
    const chars = [...it.str];
    const n = chars.length;
    const vertical = tc.styles[it.fontName]?.vertical;
    chars.forEach((ch, k) => {
      let b;
      if (vertical) {
        const h = it.height || fh * n;
        b = { x: t[4] - fh / 2, y: t[5] + (k * h) / n, w: fh, h: h / n };
      } else {
        const w = it.width || fh * n;
        b = { x: t[4] + (k * w) / n, y: t[5] - fh, w: w / n, h: fh };
      }
      b.ch = ch;
      b.at = small ? -1 : str.length + k;
      boxes.push(b);
    });
    if (!small) { str += it.str; line += it.str; }
    if (it.hasEOL) { if (!small) str += '\n'; if (line) { lines.push(line); line = ''; } }
  }
  if (line) lines.push(line);
  return { boxes, str, lines, w: vp.width, h: vp.height };
}
async function extract(i) {
  if (!pageData[i]) {
    const d = await src.text(i);
    d.picture = !hasText(d);   // a picture page: its text comes from reading the picture
    if (d.picture) {
      for (const line of book.pageText?.[i]?.lines || []) addChars(d, line);
      // (a bubble read over text the page read already holds is a second copy: skip it)
      for (const o of book.ocr?.[i] || []) for (const l of o.lines || (o.chars ? [o.chars] : [])) if (!covered(d, l)) addChars(d, l);
    }
    pageData[i] = d;
  }
  return pageData[i];
}
// add read characters (page units) to a page's text; returns where they start
function addChars(d, chars) {
  const at = d.str.length;
  chars.forEach((c, k) => d.boxes.push({ ch: c.ch, x: c.x, y: c.y, w: c.w, h: c.h, at: at + k }));
  d.str += chars.map(c => c.ch).join('') + '\n';
  return at;
}
// most of these characters sit on text the page already has
function covered(d, chars) {
  const on = c => { const cx = c.x + c.w / 2, cy = c.y + c.h / 2;
    return d.boxes.some(b => b.at >= 0 && cx >= b.x - b.w * 0.3 && cx <= b.x + b.w * 1.3 && cy >= b.y - b.h * 0.3 && cy <= b.y + b.h * 1.3); };
  return chars.filter(on).length * 2 >= chars.length;
}
const JA = /[぀-ヿ一-鿿々ー]/;
const jaShare = chars => chars.filter(c => JA.test(c.ch)).length / chars.length;
const hasText = d => d.boxes.some(b => isKanji(b.ch) || /[぀-ヿ]/.test(b.ch));

// Count every kanji in the book (runs once per book, result saved on the record)
export async function index(progress) {
  const counts = {};
  let text = '';   // whole book, no furigana — used to find which words appear in it
  let textPages = 0;
  for (let i = 0; i < src.n && !src.images; i++) {   // image books have no built-in text
    const d = await extract(i);
    if (hasText(d)) textPages++;
    for (const ch of d.str) if (isKanji(ch)) counts[ch] = (counts[ch] || 0) + 1;
    text += d.str.replace(/\n/g, '') + '\n';
    progress?.(i + 1, src.n);
  }
  // text already read from pictures (kept across re-indexing)
  for (const pt of Object.values(book.pageText || {})) for (const line of pt.lines) {
    const t = line.map(c => c.ch).join('');
    for (const ch of t) if (isKanji(ch)) counts[ch] = (counts[ch] || 0) + 1;
    text += t + '\n';
  }
  for (const list of Object.values(book.ocr || {})) for (const o of list) {
    for (const ch of o.text) if (isKanji(ch)) counts[ch] = (counts[ch] || 0) + 1;
    text += o.text + '\n';
  }
  return { counts, text, textPages };
}

function contextAt(str, at) {
  if (at < 0) return '';
  const stop = /[。！？!?\n]/;
  let a = at, b = at;
  while (a > 0 && at - a < 40 && !stop.test(str[a - 1])) a--;
  while (b < str.length - 1 && b - at < 40 && !stop.test(str[b])) b++;
  return str.slice(a, b + 1).trim();
}

// ---------- page view ----------
function cssWidth() { return Math.round(readerView.clientWidth * S.zoom) - 16; }

async function layoutPages() {
  const s1 = await src.size(0);
  const ratio = s1.h / s1.w;
  const W = cssWidth();
  for (let i = 0; i < src.n; i++) {
    const el = document.createElement('div');
    el.className = 'page'; el.dataset.i = i;
    el.style.width = W + 'px'; el.style.height = Math.round(W * ratio) + 'px';
    el.innerHTML = '<canvas></canvas><div class="marks"></div><div class="tl"></div>';
    el.addEventListener('click', e => {
      // a finished text selection is not a tap
      if (!getSelection().isCollapsed) return;
      tapPage(i, el, e);
    });
    pagesEl.appendChild(el); pageEls.push(el);
  }
  observer = new IntersectionObserver(entries => {
    for (const en of entries) {
      const i = +en.target.dataset.i;
      if (en.isIntersecting) renderPage(i); else unrenderPage(i);
    }
    updatePageInfo();
  }, { root: readerView, rootMargin: '150% 0px' });
  pageEls.forEach(el => observer.observe(el));
}

async function renderPage(i) {
  if (rendered.has(i)) return;
  rendered.add(i);
  const gen = renderGen, el = pageEls[i];
  const sz = await src.size(i);
  if (gen !== renderGen || !rendered.has(i)) return;
  const W = cssWidth();
  const scale = W / sz.w;
  el.style.width = W + 'px'; el.style.height = Math.round(sz.h * scale) + 'px';
  const dpr = Math.min(window.devicePixelRatio || 1, 3);
  const cv = el.querySelector('canvas');
  try { await src.render(i, cv, scale * dpr); } catch { return; }
  if (gen !== renderGen) return;
  el.dataset.scale = scale;
  await extract(i);
  drawMarks(i);
  textLayer(i);
  if (pageData[i].picture) queueRead(i);
}

// ---------- reading whole picture pages, one at a time, in the background ----------
const readQueue = [];
let pageReading = false;
function queueRead(i) {
  if (book.pageText?.[i] || readQueue.includes(i) || book.orient === 'vertical') return;   // whole pages read horizontal text only
  readQueue.push(i); pumpReads();
}
async function pumpReads() {
  if (pageReading) return;
  // the page nearest the one being read first
  const here = currentPage() - 1;
  readQueue.sort((a, b) => Math.abs(a - here) - Math.abs(b - here));
  const i = readQueue.shift();
  if (i === undefined) return;
  if (!rendered.has(i) || book.pageText?.[i]) return pumpReads();
  pageReading = true;
  try { await readPage(i); } catch (e) { console.warn('page read failed', i, e); }
  pageReading = false;
  pumpReads();
}
async function readPage(i) {
  const b = book, d = pageData[i];
  const scale = Math.min(3, Math.max(0.6, 1400 / d.w));
  const cv = await src.crop(i, { x: 0, y: 0, w: d.w, h: d.h }, scale);
  let lines = (await ocr.readLayout(cv, { page: true }))
    // drop shapes in the drawings read as letters: unsure, not mostly Japanese, or under 3 characters
    .filter(l => l.conf >= 70 && jaShare(l.chars) >= 0.6 && l.chars.filter(c => JA.test(c.ch)).length >= 3
      && l.chars.filter(c => c.ch === 'ー').length * 3 < l.chars.length)
    .map(l => l.chars.map(c => ({ ch: c.ch, x: c.x / scale, y: c.y / scale, w: c.w / scale, h: c.h / scale })));
  if (b !== book) return;
  lines = lines.filter(l => !covered(d, l));   // a bubble already read there
  (book.pageText ||= {})[i] = { lines };
  for (const line of lines) addChars(d, line);
  if (lines.length) { addToBook(lines.map(l => l.map(c => c.ch).join('')).join('\n')); drawMarks(i); textLayer(i); }
  else onBookChange?.(book);
}

// short message at the bottom of the reader
const noteEl = $('indexing');
function note(msg, ms) { noteEl.textContent = msg; noteEl.hidden = !msg; clearTimeout(noteEl._t); if (ms) noteEl._t = setTimeout(() => (noteEl.hidden = true), ms); }

// highlight characters at..at2 of a page, as if the reader had dragged across them
function selectChars(i, a, b) {
  const spans = [...pageEls[i].querySelectorAll('.tl span')];
  const inSpan = at => spans.find(s => at >= +s.dataset.a && at < +s.dataset.a + +s.dataset.n);
  const s1 = inSpan(a), s2 = inSpan(b);
  if (!s1 || !s2) return;
  const r = document.createRange();
  r.setStart(s1.firstChild, a - +s1.dataset.a); r.setEnd(s2.firstChild, b - +s2.dataset.a + 1);
  getSelection().removeAllRanges(); getSelection().addRange(r);
}

// Invisible copy of the page text over the picture, so a long-press selects text like in a PDF viewer.
// One piece of text per printed line (in reading order), stretched to cover the line, so the
// highlight and the drag handles run smoothly along the line.
const measureCtx = document.createElement('canvas').getContext('2d');
function textLayer(i) {
  const el = pageEls[i], d = pageData[i];
  if (!el || !d || !el.dataset.scale) return;
  const s = +el.dataset.scale, tl = el.querySelector('.tl');
  const chars = d.boxes.filter(b => b.at >= 0).sort((a, b) => a.at - b.at);
  const runs = [];
  for (const b of chars) {
    const r = runs[runs.length - 1], last = r && r.chars[r.chars.length - 1];
    let join = false;
    if (d.picture) {   // text read from the picture: the reader already grouped it into lines (a line break skips one place)
      if (r && b.at === last.at + 1) r.chars.push(b); else runs.push({ chars: [b], v: false });
      continue;
    }
    const sz = x => Math.max(x.w, x.h);   // (max: a read ー is wide but flat)
    if (r && b.at === last.at + 1 && sz(b) > sz(last) * 0.75 && sz(b) < sz(last) / 0.75) {   // a size change (furigana, headings) starts a new piece
      const across = Math.abs(b.y - last.y) < last.h * 0.5 && b.x >= last.x - 1;      // same horizontal line
      const down = Math.abs(b.x - last.x) < last.w * 0.5 && b.y >= last.y - 1;        // same vertical column
      if (r.chars.length === 1) { if (across) { r.v = false; join = true; } else if (down) { r.v = true; join = true; } }
      else join = r.v ? down : across;
    }
    if (join) r.chars.push(b); else runs.push({ chars: [b], v: false });
  }
  let html = '';
  for (const r of runs) {
    const c = r.chars, text = c.map(b => b.ch).join('');
    const x0 = Math.min(...c.map(b => b.x)), y0 = Math.min(...c.map(b => b.y));
    const x1 = Math.max(...c.map(b => b.x + b.w)), y1 = Math.max(...c.map(b => b.y + b.h));
    if (d.picture && c.length > 1) r.v = y1 - y0 > (x1 - x0) * 1.5;   // a read column of vertical text
    const size = (r.v ? x1 - x0 : y1 - y0) * s, long = (r.v ? y1 - y0 : x1 - x0) * s;
    measureCtx.font = `${size}px sans-serif`;
    const natural = r.v ? size * [...text].length : measureCtx.measureText(text).width;
    const k = natural ? long / natural : 1;
    const style = `left:${x0 * s}px;top:${y0 * s}px;font-size:${size}px;` +
      (r.v ? `writing-mode:vertical-rl;transform:scaleY(${k})` : `transform:scaleX(${k})`);
    html += `<span data-a="${c[0].at}" data-n="${c.length}" style="${style}">${esc(text)}</span>`;
  }
  tl.innerHTML = html;
}

function unrenderPage(i) {
  if (!rendered.has(i)) return;
  rendered.delete(i);
  const cv = pageEls[i]?.querySelector('canvas');
  if (cv) { cv.width = 0; cv.height = 0; }
  const tl = pageEls[i]?.querySelector('.tl');
  if (tl) tl.innerHTML = '';
  src?.release?.(i);
}

function drawMarks(i) {
  const el = pageEls[i], d = pageData[i];
  if (!el || !d || !el.dataset.scale) return;
  const s = +el.dataset.scale, m = el.querySelector('.marks');
  const box = (cls, b) => `<div class="${cls}" style="left:${b.x * s}px;top:${b.y * s}px;width:${b.w * s}px;height:${b.h * s}px"></div>`;
  let html = '';
  for (const o of book.ocr[i] || []) html += box('r', o);   // regions already read from the picture
  if (reading && reading.page === i) html += box('o', reading.rect);
  for (const b of d.boxes) {
    const tapped = tapMark && tapMark.page === i && tapMark.box === b;
    if (!tapped && !isFlagged(b.ch)) continue;
    html += box(tapped ? 't' : 'f', b);
  }
  m.innerHTML = html;
}

function pagePoint(i, el, e) {
  const r = el.getBoundingClientRect();
  const s = +el.dataset.scale || r.width / (pageData[i]?.w || r.width);
  return { x: (e.clientX - r.left) / s, y: (e.clientY - r.top) / s, s };
}

async function tapPage(i, el, e) {
  const d = await extract(i);
  const { x, y, s } = pagePoint(i, el, e);
  // nearest kanji box within a finger's reach (~5 mm)
  const reach = 14 / s;
  let best = null, bestD = Infinity;
  for (const b of d.boxes) {
    if (!isKanji(b.ch)) continue;
    const dx = Math.max(b.x - x, 0, x - (b.x + b.w));
    const dy = Math.max(b.y - y, 0, y - (b.y + b.h));
    const dist = Math.hypot(dx, dy);
    if (dist < bestD) { bestD = dist; best = b; }
  }
  const prev = tapMark;
  if (!best || bestD > reach) {
    tapMark = null; if (prev) drawMarks(prev.page); onTap(null);
    if (!d.picture) return;
    // a bubble already read: highlight its text again
    // (on its text, not anywhere in the area that was read)
    const near = 10 / s, inText = o => o.chars.some(c => x >= c.x - near && x <= c.x + c.w + near && y >= c.y - near && y <= c.y + c.h + near);
    const prevRead = (book.ocr[i] || []).find(o => o.chars?.length && inText(o));
    if (prevRead) {
      const atOf = c => d.boxes.find(b => b.x === c.x && b.y === c.y && b.ch === c.ch)?.at;
      const a = atOf(prevRead.chars[0]), z = atOf(prevRead.chars[prevRead.chars.length - 1]);
      if (a !== undefined && z !== undefined) selectChars(i, a, z);
      return;
    }
    // on text the page already has: nothing to read (press and hold to select it)
    if (d.boxes.some(b => b.at >= 0 && x >= b.x - near && x <= b.x + b.w + near && y >= b.y - near && y <= b.y + b.h + near)) return;
    // otherwise read the speech bubble under the finger
    const cv = el.querySelector('canvas');
    const k = cv.width / d.w;   // canvas pixels per page unit
    const r = ocr.findBubble(cv, x * k, y * k);
    return readRegion(i, { x: r.x / k, y: r.y / k, w: r.w / k, h: r.h / k }, r.guessed);
  }
  tapMark = { page: i, box: best };
  if (prev && prev.page !== i) drawMarks(prev.page);
  drawMarks(i);
  onTap(best.ch, contextAt(d.str, best.at));
}

// ---------- reading text from the picture ----------
let reading = null; // { page, rect }
async function readRegion(i, rect, guessed) {
  const d = pageData[i];
  rect = clampRect(rect, d.w, d.h);
  if (rect.w < 4 || rect.h < 4) return;
  reading = { page: i, rect }; drawMarks(i);
  note('Reading the text…');
  try {
    // render the region sharply: aim for ~1500 px on the long side
    const scale = Math.min(6, Math.max(1, 1500 / Math.max(rect.w, rect.h)));
    const crop = await src.crop(i, rect, scale);
    const { vertical, rtl } = direction(rect);
    const found = (await ocr.readLayout(crop, { vertical }))
      // no bubble outline under the finger: the read is often the drawing, so keep only sure lines
      .filter(l => jaShare(l.chars) >= 0.5 && (!guessed || (l.conf >= 75 && l.chars.filter(c => JA.test(c.ch) && c.ch !== 'ー').length >= 3)))
      .map(l => l.chars.map(c => ({ ch: c.ch, x: rect.x + c.x / scale, y: rect.y + c.y / scale, w: c.w / scale, h: c.h / scale })));
    // text the page already holds is not added twice
    const lines = found.filter(l => !covered(d, l));
    if (found.length && !lines.length) { note('That text is already on the page: press and hold it to select.', 3000); return; }
    // reading order of the lines (columns), and of the characters in a right-to-left horizontal line
    const mid = l => l.reduce((t, c) => t + c.x + c.w / 2, 0) / l.length;
    if (vertical) lines.sort((a, b) => rtl ? mid(b) - mid(a) : mid(a) - mid(b));
    else if (rtl) lines.forEach(l => l.reverse());
    const chars = lines.flat();
    if (!chars.length) { note('No Japanese text found there. Try tapping closer to the middle of the bubble.', 3500); return; }
    const text = chars.map(c => c.ch).join('');
    (book.ocr[i] ||= []).push({ ...rect, text, vertical, chars, lines });
    addToBook(text);
    const ats = lines.map(l => addChars(d, l)), at = ats[0], end = ats[ats.length - 1] + lines[lines.length - 1].length - 1;
    note('');
    drawMarks(i); textLayer(i);
    selectChars(i, at, end);   // highlighted on the page, ready to translate
  } catch (err) {
    note('Could not read text: ' + err.message, 4000);
  } finally {
    reading = null; drawMarks(i);
  }
}
const clampRect = (r, W, H) => {
  const x = Math.max(0, r.x), y = Math.max(0, r.y);
  return { x, y, w: Math.min(W, r.x + r.w) - x, h: Math.min(H, r.y + r.h) - y };
};
// ---------- text direction (per book): how text in pictures is read ----------
// orient: 'auto' | 'horizontal' | 'vertical'; order: 'auto' | 'ltr' | 'rtl'
export const textDir = () => ({ orient: book?.orient || 'auto', order: book?.order || 'auto' });
function direction(rect) {
  const { orient, order } = textDir();
  const vertical = orient === 'vertical' || (orient === 'auto' && rect.h > rect.w * 1.15);
  const rtl = order === 'rtl' || (order === 'auto' && vertical);   // Japanese: vertical columns run right to left
  return { vertical, rtl };
}
// change it, and read this book's pictures again the new way
export function setTextDir(patch) {
  if (!book) return;
  Object.assign(book, patch);
  for (const list of Object.values(book.ocr || {})) for (const o of list) removeFromBook(o.text);
  for (const pt of Object.values(book.pageText || {})) for (const l of pt.lines) removeFromBook(l.map(c => c.ch).join(''));
  book.ocr = {}; book.pageText = {};
  getSelection().removeAllRanges();
  readQueue.length = 0;
  pageData.forEach((d, i) => { if (d?.picture) pageData[i] = undefined; });
  onBookChange?.(book);
  for (const i of rendered) extract(i).then(() => { drawMarks(i); textLayer(i); if (pageData[i].picture) queueRead(i); });
}

function addToBook(text) {
  book.counts ||= {};
  for (const ch of text) if (isKanji(ch)) book.counts[ch] = (book.counts[ch] || 0) + 1;
  book.text = (book.text || '') + text + '\n';
  textEl.innerHTML = '';   // text view rebuilds with the new text
  onBookChange?.(book);
}
function removeFromBook(text) {
  for (const ch of text) if (isKanji(ch) && book.counts[ch]) { if (--book.counts[ch] <= 0) delete book.counts[ch]; }
  book.text = (book.text || '').replace(text + '\n', '');
  onBookChange?.(book);
}


export function clearTap() {
  const prev = tapMark; tapMark = null;
  if (prev?.page !== undefined) drawMarks(prev.page);
  textEl.querySelector('.k.t')?.classList.remove('t');
}

export function refreshMarks() {
  for (const i of rendered) drawMarks(i);
  textEl.querySelectorAll('.k').forEach(sp => sp.classList.toggle('f', isFlagged(sp.textContent)));
  ocr.refreshFlags();
}

function currentPage() {
  const top = readerView.scrollTop + readerView.clientHeight * 0.3;
  const els = S.textMode ? [...textEl.querySelectorAll('.pg')] : pageEls;
  let p = 0;
  els.forEach((el, i) => { if (el.offsetTop <= top) p = i; });
  return p + 1;
}
function updatePageInfo() {
  if (!src) return;
  const p = currentPage();
  $('pageInfo').textContent = `${p} / ${src.n}`;
  if (book && book.page !== p) { book.page = p; onBookChange?.(book); }
}
let onBookChange = null;
export function setPageListener(fn) { onBookChange = fn; }
readerView.addEventListener('scroll', () => { clearTimeout(readerView._t); readerView._t = setTimeout(updatePageInfo, 150); });

function scrollToPage(p) {
  const els = S.textMode ? [...textEl.querySelectorAll('.pg')] : pageEls;
  const el = els[p - 1];
  if (el) readerView.scrollTop = el.offsetTop - 50;
  updatePageInfo();
}

function showPages() {
  textEl.hidden = true; pagesEl.hidden = false;
  $('modeBtn').textContent = 'Text view';
}

// ---------- text view ----------
const esc = s => s.replace(/[&<>]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' }[c]));
function wrapKanji(s) {
  let out = '';
  for (const ch of s) out += isKanji(ch) ? `<span class="k${isFlagged(ch) ? ' f' : ''}">${ch}</span>` : esc(ch);
  return out;
}
async function showText(progress) {
  pagesEl.hidden = true; textEl.hidden = false;
  $('modeBtn').textContent = 'Page view';
  textEl.style.setProperty('--tsize', S.textSize + 'px');
  if (!textEl.childElementCount) {
    let html = '';
    for (let i = 0; i < src.n; i++) {
      // picture pages have no built-in text: don't decode every picture (a big comic ran the phone out of memory)
      const d = src.images ? { lines: [] } : await extract(i);
      progress?.(i + 1, src.n);
      html += `<div class="pg">Page ${i + 1}</div>`;
      // join wrapped lines; break paragraphs after sentence-ending lines
      let para = '';
      for (const ln of d.lines) {
        para += ln;
        if (/[。」』！？!?]$/.test(ln)) { html += `<p>${wrapKanji(para)}</p>`; para = ''; }
      }
      if (para) html += `<p>${wrapKanji(para)}</p>`;
      for (const line of book.pageText?.[i]?.lines || []) html += `<p class="ocr">${wrapKanji(line.map(c => c.ch).join(''))}</p>`;
      for (const o of book.ocr[i] || []) html += `<p class="ocr">${wrapKanji(o.text)}</p>`;
    }
    textEl.innerHTML = html.replace(/(<div class="pg">Page \d+<\/div>)+$/, '') ||
      '<p class="hint">No text yet. In page view, tap a speech bubble to read text from the picture.</p>';
  }
}
textEl.addEventListener('click', e => {
  const sp = e.target.closest('.k');
  textEl.querySelector('.k.t')?.classList.remove('t');
  if (!sp) { onTap(null); return; }
  sp.classList.add('t');
  const p = sp.parentElement.textContent;
  // context: the sentence around the tapped character
  const before = [...sp.parentElement.querySelectorAll('.k')].indexOf(sp);
  let at = -1, seen = -1;
  for (let k = 0; k < p.length; k++) if (isKanji(p[k]) && ++seen === before) { at = k; break; }
  onTap(sp.textContent, contextAt(p, at));
});

export async function toggleMode() {
  if (!src) return;
  const p = currentPage();
  S.textMode = book.textMode = !S.textMode; save();   // remembered per book
  onBookChange?.(book);
  if (S.textMode) await showText(); else showPages();
  requestAnimationFrame(() => scrollToPage(p));
}

// re-fit pages when the screen width changes (rotation, window resize)
let lastW = 0, resizeT = null;
window.addEventListener('resize', () => {
  clearTimeout(resizeT);
  resizeT = setTimeout(() => { if (src && !S.textMode && readerView.clientWidth && readerView.clientWidth !== lastW) { lastW = readerView.clientWidth; zoom(0); } }, 200);
});

export async function zoom(dir) {
  if (!src) return;
  if (S.textMode) {
    S.textSize = Math.max(14, Math.min(40, S.textSize + dir * 3)); save();
    textEl.style.setProperty('--tsize', S.textSize + 'px');
    return;
  }
  const p = currentPage();
  S.zoom = Math.max(1, Math.min(3, +(S.zoom + dir * 0.25).toFixed(2))); save();
  renderGen++;
  [...rendered].forEach(unrenderPage);
  const ratioOf = el => el.offsetHeight / el.offsetWidth;
  const W = cssWidth();
  pageEls.forEach(el => { const r = ratioOf(el); el.style.width = W + 'px'; el.style.height = Math.round(W * r) + 'px'; });
  scrollToPage(p);
  // re-trigger the observer for pages now in view
  pageEls.forEach(el => { observer.unobserve(el); observer.observe(el); });
}
