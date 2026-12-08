// Reading Japanese text from pictures (manga pages, scans, photos) with Tesseract, on the phone.
import { isKanji } from './kanji.js';
import { isFlagged } from './store.js';
import * as tr from './translate.js';

const base = new URL('./lib/tesseract/', location.href).href;
let libP = null;
const workers = {};

function loadLib() {
  if (!libP) libP = new Promise((res, rej) => {
    const s = document.createElement('script');
    s.src = base + 'tesseract.min.js'; s.onload = () => res(window.Tesseract); s.onerror = () => rej(new Error('could not load the text reader'));
    document.head.appendChild(s);
  });
  return libP;
}
function worker(lang, psm) {
  // 5 = one block of vertical text, 6 = one block of horizontal text, 11 = scattered text anywhere on a whole page
  psm ||= lang === 'jpn_vert' ? '5' : '6';
  const key = lang + '/' + psm;
  if (!workers[key]) workers[key] = loadLib().then(async T => {
    const w = await T.createWorker(lang, 1, {
      workerPath: base + 'worker.min.js', corePath: base, langPath: base + 'lang', gzip: false,
      cachePath: 'kr-ocr-1',   // bump if the language files change, so phones don't keep an old copy
    });
    await w.setParameters({ tessedit_pageseg_mode: psm });
    return w;
  });
  return workers[key];
}

// Read text and where each character is: lines of { conf, chars: [{ ch, x, y, w, h }] } in canvas pixels.
// page = a whole page (find the text among the pictures); otherwise one speech bubble / region.
export async function readLayout(canvas, { vertical = false, page = false } = {}) {
  if (!page) clearEdges(canvas);
  // whole pages read best as they are; a bubble reads best padded, grey and with more contrast
  const pad = page ? 0 : 24, cv = page ? canvas : document.createElement('canvas');
  if (!page) {
    cv.width = canvas.width + pad * 2; cv.height = canvas.height + pad * 2;
    const g = cv.getContext('2d');
    g.fillStyle = '#fff'; g.fillRect(0, 0, cv.width, cv.height);
    g.filter = 'grayscale(1) contrast(1.4)';
    g.drawImage(canvas, pad, pad);
  }
  const w = await (page ? worker('jpn', '11') : worker(vertical ? 'jpn_vert' : 'jpn'));
  const { data } = await w.recognize(cv, {}, { blocks: true });
  return (data.blocks || []).flatMap(b => b.paragraphs.flatMap(p => p.lines)).map(l => {
    const syms = l.words.flatMap(wd => wd.symbols).filter(s => s.text.trim() && !/[|_~^`¦\\\[\]{}<>]/.test(s.text));
    const { x0, y0, x1, y1 } = l.bbox, n = syms.length;
    // vertical text: the reader's character positions are unusable but its columns are good: space the characters down the column
    const chars = vertical
      ? syms.map((s, k) => ({ ch: s.text, x: x0 - pad, y: y0 - pad + k * (y1 - y0) / n, w: x1 - x0, h: (y1 - y0) / n }))
      : syms.map(s => ({ ch: s.text, x: s.bbox.x0 - pad, y: s.bbox.y0 - pad, w: s.bbox.x1 - s.bbox.x0, h: s.bbox.y1 - s.bbox.y0 }));
    return { conf: l.confidence, chars };
  }).filter(l => l.chars.length);
}

// Clean up: Japanese has no spaces; drop stray symbols the recognizer invents.
export function clean(t) {
  t = t.replace(/\s+/g, '').replace(/[|_~^`¦\\\[\]{}<>]/g, '');
  return /[぀-ヿ一-鿿]/.test(t) ? t : '';
}

// Whiten dark shapes that touch the edge of the crop: bubble outlines, panel borders,
// art cut off by the box. Text sits inside, away from the edge, and survives.
export function clearEdges(c) {
  const W = c.width, H = c.height, g = c.getContext('2d', { willReadFrequently: true });
  const im = g.getImageData(0, 0, W, H), d = im.data;
  const dark = i => d[i * 4] * 0.3 + d[i * 4 + 1] * 0.59 + d[i * 4 + 2] * 0.11 < 200;
  const seen = new Uint8Array(W * H), q = new Int32Array(W * H);
  let t = 0, h = 0;
  const push = i => { if (!seen[i] && dark(i)) { seen[i] = 1; q[t++] = i; } };
  for (let x = 0; x < W; x++) { push(x); push((H - 1) * W + x); }
  for (let y = 0; y < H; y++) { push(y * W); push(y * W + W - 1); }
  while (h < t) {
    const i = q[h++], x = i % W;
    d[i * 4] = d[i * 4 + 1] = d[i * 4 + 2] = 255;
    if (x > 0) push(i - 1); if (x < W - 1) push(i + 1); if (i >= W) push(i - W); if (i < W * (H - 1)) push(i + W);
  }
  g.putImageData(im, 0, 0);
}

export async function recognize(canvas, vertical) {
  clearEdges(canvas);
  // white margin + grayscale helps the recognizer
  const pad = 24, cv = document.createElement('canvas');
  cv.width = canvas.width + pad * 2; cv.height = canvas.height + pad * 2;
  const g = cv.getContext('2d');
  g.fillStyle = '#fff'; g.fillRect(0, 0, cv.width, cv.height);
  g.filter = 'grayscale(1) contrast(1.4)';
  g.drawImage(canvas, pad, pad);
  const w = await worker(vertical ? 'jpn_vert' : 'jpn');
  const { data } = await w.recognize(cv);
  return clean(data.text || '');
}

// Find the speech bubble around a point: flood-fill the light area under the finger,
// and return its bounding box (in canvas pixels). Falls back to a box around the point.
export const BUBBLE = { light: 185, maxShare: 0.3, minArea: 600, search: 18 };
export function findBubble(cv, px, py) {
  const W = cv.width, H = cv.height;
  px = Math.round(px); py = Math.round(py);
  const fallback = () => {
    const w = W * 0.3, h = Math.min(H, W * 0.4);
    return { x: px - w / 2, y: py - h / 2, w, h, guessed: true };
  };
  if (!W || !H) return fallback();
  const img = cv.getContext('2d', { willReadFrequently: true }).getImageData(0, 0, W, H).data;
  const light = i => (img[i * 4] * 0.3 + img[i * 4 + 1] * 0.59 + img[i * 4 + 2] * 0.11) >= BUBBLE.light;
  // start on a light pixel near the finger (the finger may land on a letter)
  let start = -1;
  for (let r = 0; r <= BUBBLE.search && start < 0; r += 2)
    for (let dy = -r; dy <= r && start < 0; dy += 2) for (let dx = -r; dx <= r; dx += 2) {
      const x = px + dx, y = py + dy;
      if (x >= 0 && y >= 0 && x < W && y < H && light(y * W + x)) { start = y * W + x; break; }
    }
  if (start < 0) return fallback();
  const seen = new Uint8Array(W * H), q = new Int32Array(W * H);
  let head = 0, tail = 0, area = 0, minX = W, minY = H, maxX = 0, maxY = 0;
  const limit = W * H * BUBBLE.maxShare;
  q[tail++] = start; seen[start] = 1;
  while (head < tail) {
    const i = q[head++], x = i % W, y = (i / W) | 0;
    area++;
    if (area > limit) return fallback();   // not an enclosed bubble (open page background)
    if (x < minX) minX = x; if (x > maxX) maxX = x; if (y < minY) minY = y; if (y > maxY) maxY = y;
    if (x > 0 && !seen[i - 1] && light(i - 1)) { seen[i - 1] = 1; q[tail++] = i - 1; }
    if (x < W - 1 && !seen[i + 1] && light(i + 1)) { seen[i + 1] = 1; q[tail++] = i + 1; }
    if (y > 0 && !seen[i - W] && light(i - W)) { seen[i - W] = 1; q[tail++] = i - W; }
    if (y < H - 1 && !seen[i + W] && light(i + W)) { seen[i + W] = 1; q[tail++] = i + W; }
  }
  if (area < BUBBLE.minArea) return fallback();
  return { x: minX - 3, y: minY - 3, w: maxX - minX + 6, h: maxY - minY + 6 };
}

// ---------- result panel ----------
const panel = document.createElement('div');
panel.id = 'ocrPanel'; panel.hidden = true;
panel.innerHTML = `<div class="ocr-head"><span class="ocr-status"></span>
  <button class="pill ocr-tr" hidden>⇄ Translate</button><button class="pill ocr-flip" hidden>⟲ Other direction</button><button class="icon ocr-close" aria-label="Close">×</button></div>
  <div class="ocr-text"></div>`;
document.body.appendChild(panel);
const statusEl = panel.querySelector('.ocr-status'), textEl = panel.querySelector('.ocr-text'), flipBtn = panel.querySelector('.ocr-flip');
panel.querySelector('.ocr-close').onclick = () => hidePanel();
const trBtn = panel.querySelector('.ocr-tr');
trBtn.onclick = () => tr.open(curText);
let tapCb = null, curText = '';

export function hidePanel() { panel.hidden = true; }
export function showStatus(msg, isError) {
  panel.hidden = false; flipBtn.hidden = true; trBtn.hidden = true;
  statusEl.textContent = msg; statusEl.classList.toggle('err', !!isError);
  textEl.innerHTML = '';
}
const esc = s => s.replace(/[&<>]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' }[c]));
export function showResult(text, onTap, onFlip) {
  panel.hidden = false; curText = text; tapCb = onTap;
  statusEl.textContent = 'Tap a kanji, or select words'; statusEl.classList.remove('err');
  flipBtn.hidden = !onFlip; flipBtn.onclick = onFlip || null; trBtn.hidden = false;
  let html = '';
  for (const ch of text) html += isKanji(ch) ? `<span class="k${isFlagged(ch) ? ' f' : ''}">${ch}</span>` : esc(ch);
  textEl.innerHTML = html;
}
export function refreshFlags() { textEl.querySelectorAll('.k').forEach(sp => sp.classList.toggle('f', isFlagged(sp.textContent))); }
textEl.addEventListener('click', e => {
  const sp = e.target.closest('.k');
  textEl.querySelector('.k.t')?.classList.remove('t');
  if (!sp) return;
  sp.classList.add('t');
  tapCb?.(sp.textContent, curText);
});
