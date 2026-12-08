// Drawing practice: draw a kanji stroke by stroke; each stroke is checked against KanjiVG.
const $ = id => document.getElementById(id);
const NS = 'http://www.w3.org/2000/svg';
const guide = $('pGuide'), canvas = $('pCanvas'), msg = $('pMsg');
const ctx = canvas.getContext('2d');

// Tuning (units: the 109 x 109 KanjiVG box)
export const TUNE = { samples: 24, maxMeanDist: 15, maxEndDist: 24, shortStroke: 14, autoHintAfter: 2 };

let cur = null; // { paths, pts[][], next, misses[], usedHelp, mode, onDone }

const measure = document.createElementNS(NS, 'path');
const measureSvg = document.createElementNS(NS, 'svg');
measureSvg.setAttribute('style', 'position:absolute;width:0;height:0;visibility:hidden');
measureSvg.appendChild(measure); document.body.appendChild(measureSvg);

export function samplePath(d, n = TUNE.samples) {
  measure.setAttribute('d', d);
  const L = measure.getTotalLength();
  const out = [];
  for (let k = 0; k < n; k++) { const p = measure.getPointAtLength((L * k) / (n - 1)); out.push([p.x, p.y]); }
  out.len = L;
  return out;
}
export function resample(pts, n = TUNE.samples) {
  if (pts.length < 2) return Array(n).fill(pts[0] || [0, 0]);
  const seg = [0];
  for (let k = 1; k < pts.length; k++) seg.push(seg[k - 1] + Math.hypot(pts[k][0] - pts[k - 1][0], pts[k][1] - pts[k - 1][1]));
  const L = seg[seg.length - 1], out = [];
  let j = 1;
  for (let k = 0; k < n; k++) {
    const t = (L * k) / (n - 1);
    while (j < pts.length - 1 && seg[j] < t) j++;
    const a = pts[j - 1], b = pts[j], u = seg[j] === seg[j - 1] ? 0 : (t - seg[j - 1]) / (seg[j] - seg[j - 1]);
    out.push([a[0] + (b[0] - a[0]) * u, a[1] + (b[1] - a[1]) * u]);
  }
  out.len = L;
  return out;
}
const dist = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]);
const meanDist = (A, B) => A.reduce((s, p, k) => s + dist(p, B[k]), 0) / A.length;

// Returns 'ok' | 'reverse' | 'miss'
export function judge(user, target) {
  const rev = [...target].reverse();
  if (target.len < TUNE.shortStroke || user.len < TUNE.shortStroke) {
    // dots and ticks: only position and rough direction matter
    const c = p => [(p[0][0] + p[p.length - 1][0]) / 2, (p[0][1] + p[p.length - 1][1]) / 2];
    if (dist(c(user), c(target)) > TUNE.maxEndDist) return 'miss';
    if (user.len > 4 && target.len > 4 && dist(user[0], target[0]) > dist(user[0], rev[0]) + 4) return 'reverse';
    return 'ok';
  }
  const f = meanDist(user, target), r = meanDist(user, rev);
  const ends = Math.max(dist(user[0], target[0]), dist(user[user.length - 1], target[target.length - 1]));
  if (f <= TUNE.maxMeanDist && ends <= TUNE.maxEndDist) return 'ok';
  if (r <= TUNE.maxMeanDist && r < f) return 'reverse';
  return 'miss';
}

function el(tag, attrs) { const e = document.createElementNS(NS, tag); for (const k in attrs) e.setAttribute(k, attrs[k]); return e; }

function drawGuide() {
  guide.innerHTML = '';
  if (cur.mode === 'trace') cur.paths.forEach(d => guide.appendChild(el('path', { d, class: 'ghost' })));
  for (let k = 0; k < cur.next; k++) guide.appendChild(el('path', { d: cur.paths[k], class: 'done' }));
  if (cur.mode === 'trace' && cur.next < cur.paths.length) {
    const s = cur.pts[cur.next][0];
    guide.appendChild(el('circle', { cx: s[0], cy: s[1], r: 3, class: 'start' }));
  }
}

function setMsg(t, cls = '') { msg.textContent = t; msg.className = 'p-msg ' + cls; }

function showStroke(k, ms = 900) {
  const p = el('path', { d: cur.paths[k], class: 'hint' });
  guide.appendChild(p);
  setTimeout(() => p.remove(), ms);
}

export function start(paths, mode, onDone) {
  cur = { paths, pts: paths.map(d => samplePath(d)), next: 0, misses: paths.map(() => 0), usedHelp: false, hinted: false, revealed: false, mode, onDone };
  sizeCanvas(); drawGuide();
  setMsg(mode === 'trace' ? 'Trace it. Start at the dot.' : 'Draw it from memory.');
  $('pButtons').hidden = false; $('pDone').hidden = true;
}
export function restart() { if (cur) start(cur.paths, cur.mode, cur.onDone); }
export function hint() {
  if (!cur || cur.next >= cur.paths.length) return;
  cur.usedHelp = cur.hinted = true; showStroke(cur.next, 1200);
}
export function reveal() {
  if (!cur || cur.next >= cur.paths.length) return;
  cur.usedHelp = cur.revealed = true;
  const k = cur.next;
  const p = el('path', { d: cur.paths[k], class: 'done' });
  const L = cur.pts[k].len;
  p.style.strokeDasharray = L; p.style.strokeDashoffset = L;
  p.style.transition = 'stroke-dashoffset .6s linear';
  guide.appendChild(p);
  requestAnimationFrame(() => requestAnimationFrame(() => (p.style.strokeDashoffset = 0)));
  setTimeout(() => accept(true), 650);
}

function accept(silent) {
  cur.next++;
  drawGuide();
  if (cur.next >= cur.paths.length) return finish();
  if (!silent) setMsg(`Stroke ${cur.next} ✓`, 'good');
}
function finish() {
  const mistakes = cur.misses.filter(m => m > 0).length;
  const perfect = mistakes === 0 && !cur.usedHelp;
  setMsg(perfect ? 'Perfect! ✓' : cur.usedHelp ? 'Done (with help)' : `Done — ${mistakes} stroke${mistakes > 1 ? 's' : ''} needed another try`, perfect ? 'good' : '');
  $('pButtons').hidden = true; $('pDone').hidden = false;
  cur.onDone?.({ mistakes, usedHelp: cur.usedHelp, hinted: cur.hinted, revealed: cur.revealed, mode: cur.mode });
}

// ---------- input ----------
let live = null;
function sizeCanvas() {
  const r = canvas.getBoundingClientRect(), dpr = window.devicePixelRatio || 1;
  canvas.width = Math.round(r.width * dpr); canvas.height = Math.round(r.height * dpr);
}
function toBox(e) {
  const r = canvas.getBoundingClientRect();
  return [((e.clientX - r.left) / r.width) * 109, ((e.clientY - r.top) / r.height) * 109];
}
function ink(color) {
  const s = canvas.width / 109;
  ctx.clearRect(0, 0, canvas.width, canvas.height);
  if (!live || live.length < 1) return;
  ctx.strokeStyle = color; ctx.lineWidth = 4 * s; ctx.lineCap = ctx.lineJoin = 'round';
  ctx.beginPath(); ctx.moveTo(live[0][0] * s, live[0][1] * s);
  for (const p of live) ctx.lineTo(p[0] * s, p[1] * s);
  if (live.length === 1) ctx.lineTo(live[0][0] * s + 0.1, live[0][1] * s);
  ctx.stroke();
}
const inkColor = () => getComputedStyle(document.documentElement).getPropertyValue('--stroke').trim() || '#000';
const badColor = () => getComputedStyle(document.documentElement).getPropertyValue('--bad').trim() || 'red';

canvas.addEventListener('pointerdown', e => {
  if (!cur || cur.next >= cur.paths.length) return;
  canvas.setPointerCapture(e.pointerId);
  if (canvas.width === 0) sizeCanvas();
  live = [toBox(e)]; ink(inkColor());
});
canvas.addEventListener('pointermove', e => {
  if (!live) return;
  const evs = e.getCoalescedEvents?.();
  for (const ev of evs && evs.length ? evs : [e]) live.push(toBox(ev));
  ink(inkColor());
});
const end = () => {
  if (!live) return;
  const user = resample(live), k = cur.next;
  const verdict = judge(user, cur.pts[k]);
  if (verdict === 'ok') {
    live = null; ink();
    accept();
    return;
  }
  cur.misses[k]++;
  ink(badColor());
  live = null;
  setTimeout(() => { if (!live) ink(); }, 350);
  if (verdict === 'reverse') setMsg('Right place, wrong direction.', 'bad');
  else {
    const later = cur.pts.slice(k + 1).some(t => judge(user, t) === 'ok');
    setMsg(later ? 'That stroke comes later — wrong order.' : 'Not quite — try again.', 'bad');
  }
  if (cur.misses[k] >= TUNE.autoHintAfter) showStroke(k, 1200);
};
canvas.addEventListener('pointerup', end);
canvas.addEventListener('pointercancel', () => { live = null; ink(); });
window.addEventListener('resize', () => { if (cur) sizeCanvas(); });

// ---------- stroke-order animation for the detail page ----------
let animTimer = null;
export function animateInto(svg, paths) {
  clearTimeout(animTimer);
  svg.innerHTML = '';
  if (!paths) { svg.innerHTML = '<text x="54.5" y="58" text-anchor="middle">No stroke data</text>'; return; }
  paths.forEach(d => svg.appendChild(el('path', { d, class: 'base' })));
  const pts = paths.map(d => samplePath(d, 2));
  let k = 0;
  const step = () => {
    if (k >= paths.length) {
      pts.forEach((p, i) => { const t = el('text', { x: p[0][0] - 3, y: p[0][1] - 2 }); t.textContent = i + 1; svg.appendChild(t); });
      return;
    }
    const p = el('path', { d: paths[k], class: 'anim' });
    const L = samplePath(paths[k], 2).len;
    p.style.strokeDasharray = L; p.style.strokeDashoffset = L;
    p.style.transition = `stroke-dashoffset ${Math.max(0.25, L / 120)}s linear`;
    svg.appendChild(p);
    requestAnimationFrame(() => requestAnimationFrame(() => (p.style.strokeDashoffset = 0)));
    k++;
    animTimer = setTimeout(step, Math.max(250, (L / 120) * 1000) + 150);
  };
  step();
}
