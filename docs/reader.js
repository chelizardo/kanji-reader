// PDF reader: page view (real page images, tap a character) and text view (reflowed, large type).
import * as pdfjsLib from './lib/pdfjs/pdf.min.mjs';
import { isKanji } from './kanji.js';
import { isFlagged, S, save } from './store.js';

pdfjsLib.GlobalWorkerOptions.workerSrc = './lib/pdfjs/pdf.worker.min.mjs';

const $ = id => document.getElementById(id);
const pagesEl = $('pages'), textEl = $('textView'), readerView = $('v-reader');

let doc = null, book = null, onTap = null;
let pageEls = [], pageData = [];   // pageData[i] = { boxes, str } once text is extracted
let observer = null, rendered = new Set(), renderGen = 0;
let tapMark = null;                // { page, box } or text span

export const current = () => book;
export const _pageData = () => pageData; // for testing

export async function open(rec, tapHandler) {
  close();
  book = rec; onTap = tapHandler;
  const data = new Uint8Array(await rec.blob.arrayBuffer());
  doc = await pdfjsLib.getDocument({
    data, cMapUrl: './lib/pdfjs/cmaps/', cMapPacked: true,
    standardFontDataUrl: './lib/pdfjs/standard_fonts/',
  }).promise;
  pageData = new Array(doc.numPages);
  await layoutPages();
  if (S.textMode) await showText(); else showPages();
  const start = Math.min(rec.page || 1, doc.numPages);
  requestAnimationFrame(() => scrollToPage(start));
  return doc.numPages;
}

export function close() {
  renderGen++;
  observer?.disconnect(); observer = null;
  rendered.clear(); pageEls = []; pageData = [];
  pagesEl.innerHTML = ''; textEl.innerHTML = ''; tapMark = null;
  doc?.destroy(); doc = null; book = null;
}

// ---------- text extraction ----------
async function extract(i) {
  if (pageData[i]) return pageData[i];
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
  return (pageData[i] = { boxes, str, lines, w: vp.width, h: vp.height });
}

// Count every kanji in the book (runs once per book, result saved on the record)
export async function index(progress) {
  const counts = {};
  let text = '';   // whole book, no furigana — used to find which words appear in it
  for (let i = 0; i < doc.numPages; i++) {
    const d = await extract(i);
    for (const ch of d.str) if (isKanji(ch)) counts[ch] = (counts[ch] || 0) + 1;
    text += d.str.replace(/\n/g, '') + '\n';
    progress?.(i + 1, doc.numPages);
  }
  return { counts, text };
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
  const p1 = await doc.getPage(1);
  const v1 = p1.getViewport({ scale: 1 });
  const ratio = v1.height / v1.width;
  const W = cssWidth();
  for (let i = 0; i < doc.numPages; i++) {
    const el = document.createElement('div');
    el.className = 'page'; el.dataset.i = i;
    el.style.width = W + 'px'; el.style.height = Math.round(W * ratio) + 'px';
    el.innerHTML = '<canvas></canvas><div class="marks"></div>';
    el.addEventListener('click', e => tapPage(i, el, e));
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
  const page = await doc.getPage(i + 1);
  if (gen !== renderGen || !rendered.has(i)) return;
  const W = cssWidth();
  const v1 = page.getViewport({ scale: 1 });
  const scale = W / v1.width;
  el.style.width = W + 'px'; el.style.height = Math.round(v1.height * scale) + 'px';
  const dpr = Math.min(window.devicePixelRatio || 1, 3);
  const vp = page.getViewport({ scale: scale * dpr });
  const cv = el.querySelector('canvas');
  cv.width = Math.floor(vp.width); cv.height = Math.floor(vp.height);
  try { await page.render({ canvasContext: cv.getContext('2d'), viewport: vp }).promise; } catch { return; }
  el.dataset.scale = scale;
  await extract(i);
  drawMarks(i);
}

function unrenderPage(i) {
  if (!rendered.has(i)) return;
  rendered.delete(i);
  const cv = pageEls[i]?.querySelector('canvas');
  if (cv) { cv.width = 0; cv.height = 0; }
}

function drawMarks(i) {
  const el = pageEls[i], d = pageData[i];
  if (!el || !d || !el.dataset.scale) return;
  const s = +el.dataset.scale, m = el.querySelector('.marks');
  let html = '';
  for (const b of d.boxes) {
    const tapped = tapMark && tapMark.page === i && tapMark.box === b;
    if (!tapped && !isFlagged(b.ch)) continue;
    html += `<div class="${tapped ? 't' : 'f'}" style="left:${b.x * s}px;top:${b.y * s}px;width:${b.w * s}px;height:${b.h * s}px"></div>`;
  }
  m.innerHTML = html;
}

async function tapPage(i, el, e) {
  const d = await extract(i);
  const r = el.getBoundingClientRect();
  const s = +el.dataset.scale || r.width / d.w;
  const x = (e.clientX - r.left) / s, y = (e.clientY - r.top) / s;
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
  if (!best || bestD > reach) { tapMark = null; if (prev) drawMarks(prev.page); onTap(null); return; }
  tapMark = { page: i, box: best };
  if (prev && prev.page !== i) drawMarks(prev.page);
  drawMarks(i);
  onTap(best.ch, contextAt(d.str, best.at));
}

export function clearTap() {
  const prev = tapMark; tapMark = null;
  if (prev?.page !== undefined) drawMarks(prev.page);
  textEl.querySelector('.k.t')?.classList.remove('t');
}

export function refreshMarks() {
  for (const i of rendered) drawMarks(i);
  textEl.querySelectorAll('.k').forEach(sp => sp.classList.toggle('f', isFlagged(sp.textContent)));
}

function currentPage() {
  const top = readerView.scrollTop + readerView.clientHeight * 0.3;
  const els = S.textMode ? [...textEl.querySelectorAll('.pg')] : pageEls;
  let p = 0;
  els.forEach((el, i) => { if (el.offsetTop <= top) p = i; });
  return p + 1;
}
function updatePageInfo() {
  if (!doc) return;
  const p = currentPage();
  $('pageInfo').textContent = `${p} / ${doc.numPages}`;
  if (book && book.page !== p) { book.page = p; onPageChange?.(book); }
}
let onPageChange = null;
export function setPageListener(fn) { onPageChange = fn; }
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
    for (let i = 0; i < doc.numPages; i++) {
      const d = await extract(i);
      progress?.(i + 1, doc.numPages);
      html += `<div class="pg">Page ${i + 1}</div>`;
      // join wrapped lines; break paragraphs after sentence-ending lines
      let para = '';
      for (const ln of d.lines) {
        para += ln;
        if (/[。」』！？!?]$/.test(ln)) { html += `<p>${wrapKanji(para)}</p>`; para = ''; }
      }
      if (para) html += `<p>${wrapKanji(para)}</p>`;
    }
    textEl.innerHTML = html || '<p class="hint">No text found in this PDF.</p>';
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
  if (!doc) return;
  const p = currentPage();
  S.textMode = !S.textMode; save();
  if (S.textMode) await showText(); else showPages();
  requestAnimationFrame(() => scrollToPage(p));
}

// re-fit pages when the screen width changes (rotation, window resize)
let lastW = 0, resizeT = null;
window.addEventListener('resize', () => {
  clearTimeout(resizeT);
  resizeT = setTimeout(() => { if (doc && !S.textMode && readerView.clientWidth && readerView.clientWidth !== lastW) { lastW = readerView.clientWidth; zoom(0); } }, 200);
});

export async function zoom(dir) {
  if (!doc) return;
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
