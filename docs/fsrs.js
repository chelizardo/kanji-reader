// FSRS-6 spaced repetition (the scheduler Anki uses by default), with Anki-style learning steps.
// Pure functions, no page code: a card is a small object saved by the app.
//   st: 0 new, 1 learning, 2 review, 3 relearning
//   s: stability (days until recall chance falls to 90%), d: difficulty 1-10
//   step: which learning step, due/last: times (ms), reps, lapses, g: last grade
// Grades: 1 Again, 2 Hard, 3 Good, 4 Easy.

export const W = [0.212, 1.2931, 2.3065, 8.2956, 6.4133, 0.8334, 3.0194, 0.001, 1.8722, 0.1666, 0.796,
  1.4835, 0.0614, 0.2629, 1.6483, 0.6014, 1.8729, 0.5425, 0.0912, 0.0658, 0.1542]; // FSRS-6 defaults
export const CFG = {
  retention: 0.9,          // aim: 90% chance you still remember a card when it comes due
  learnSteps: [1, 10],     // minutes, for new cards
  relearnSteps: [10],      // minutes, after forgetting a learned card
  maxIvl: 36500,           // days
  dayStartHour: 4,         // a "day" starts at 4 am, like Anki
};
const MIN = 60e3, DAY = 864e5;
const DECAY = -W[20], FACTOR = Math.pow(0.9, 1 / DECAY) - 1;
const clampD = d => Math.min(10, Math.max(1, d));

export const recallChance = (days, s) => Math.pow(1 + FACTOR * days / s, DECAY);
export function intervalDays(s, r = CFG.retention) {
  const ivl = s / FACTOR * (Math.pow(r, 1 / DECAY) - 1);
  return Math.min(CFG.maxIvl, Math.max(1, Math.round(ivl)));
}
const initS = g => Math.max(W[g - 1], 0.1);
const initD = g => W[4] - Math.exp(W[5] * (g - 1)) + 1;
function nextD(d, g) {
  const nd = d + (-W[6] * (g - 3)) * (10 - d) / 9;          // linear damping
  return clampD(W[7] * initD(4) + (1 - W[7]) * nd);         // mean reversion
}
function recallS(d, s, r, g) {
  const hard = g === 2 ? W[15] : 1, easy = g === 4 ? W[16] : 1;
  return s * (1 + Math.exp(W[8]) * (11 - d) * Math.pow(s, -W[9]) * (Math.exp((1 - r) * W[10]) - 1) * hard * easy);
}
function forgetS(d, s, r) {
  const f = W[11] * Math.pow(d, -W[12]) * (Math.pow(s + 1, W[13]) - 1) * Math.exp((1 - r) * W[14]);
  return Math.min(f, s / Math.exp(W[17] * W[18]));
}
function shortS(s, g) {   // same-day review
  let inc = Math.exp(W[17] * (g - 3 + W[18])) * Math.pow(s, -W[19]);
  if (g >= 3) inc = Math.max(inc, 1);
  return s * inc;
}

// Start of the "day" that is `plus` days after the one holding `now` (local time, 4 am start).
export function dayStart(now, plus = 0) {
  const t = new Date(now - CFG.dayStartHour * 3600e3);
  t.setHours(0, 0, 0, 0); t.setDate(t.getDate() + plus);
  return t.getTime() + CFG.dayStartHour * 3600e3;
}
export const dayKey = now => new Date(dayStart(now)).toDateString();

export const newCard = () => ({ st: 0, s: 0, d: 0, step: 0, due: 0, last: 0, reps: 0, lapses: 0 });

// What each grade would do to this card now: { 1: card, 2: card, 3: card, 4: card }, each with .ivl
// (minutes as { min } for learning steps, days as { days } for reviews). Does not change `c`.
export function preview(c, now = Date.now()) {
  const out = {};
  const elapsed = c.last ? (now - c.last) / DAY : 0;
  const sameDay = c.last && dayStart(now) === dayStart(c.last);
  const r = c.st === 0 ? 1 : recallChance(Math.max(0, elapsed), c.s);
  const steps = c.st === 3 || (c.st === 2) ? CFG.relearnSteps : CFG.learnSteps;
  for (const g of [1, 2, 3, 4]) {
    const n = { ...c, reps: c.reps + 1, last: now, g };
    if (c.st === 0) { n.s = initS(g); n.d = clampD(initD(g)); }
    else {
      n.d = nextD(c.d, g);
      if (sameDay) n.s = shortS(c.s, g);
      else n.s = g === 1 ? forgetS(c.d, c.s, r) : recallS(c.d, c.s, r, g);
    }
    out[g] = n;
  }
  const toStep = (n, k, mins) => { n.step = k; n.due = now + mins * MIN; n.ivl = { min: mins }; };
  const toReview = (n, days) => { n.st = 2; n.step = 0; n.ivl = { days }; n.due = dayStart(now, days); };
  if (c.st === 2) {
    // a learned card: Again sends it back to relearning; the rest get intervals in days, kept in order
    out[1].st = 3; out[1].lapses = c.lapses + 1; toStep(out[1], 0, steps[0]);
    let h = intervalDays(out[2].s), gd = intervalDays(out[3].s), e = intervalDays(out[4].s);
    h = Math.min(h, gd); gd = Math.max(gd, h + 1); e = Math.max(e, gd + 1);
    toReview(out[2], h); toReview(out[3], gd); toReview(out[4], e);
  } else {
    // new / learning / relearning: walk the steps; past the last step it becomes a review card
    const k = c.st === 0 ? 0 : c.step;
    out[1].st = c.st === 3 ? 3 : 1; toStep(out[1], 0, steps[0]);
    const hardMins = k === 0 && steps.length > 1 ? (steps[0] + steps[1]) / 2 : steps[Math.min(k, steps.length - 1)] * (steps.length === 1 ? 1.5 : 1);
    out[2].st = c.st === 3 ? 3 : 1; toStep(out[2], k, Math.round(hardMins));
    const gd = intervalDays(out[3].s);
    if (c.st !== 0 && k + 1 >= steps.length || c.st === 0 && steps.length <= 1) toReview(out[3], gd);
    else { out[3].st = c.st === 3 ? 3 : 1; toStep(out[3], c.st === 0 ? (steps.length > 1 ? 1 : 0) : k + 1, steps[c.st === 0 ? Math.min(1, steps.length - 1) : k + 1]); }
    toReview(out[4], Math.max(intervalDays(out[4].s), out[3].ivl.days ? out[3].ivl.days + 1 : 1));
  }
  return out;
}

// Grade a card: returns the new card (with a little random spread on longer intervals, like Anki's fuzz).
export function grade(c, g, now = Date.now(), rand = Math.random) {
  const n = preview(c, now)[g];
  if (n.ivl.days >= 3) {
    const spread = Math.max(1, Math.round(n.ivl.days * 0.05));
    const days = Math.min(CFG.maxIvl, n.ivl.days + Math.round((rand() * 2 - 1) * spread));
    n.ivl = { days }; n.due = dayStart(now, days);
  }
  delete n.ivl;
  return n;
}

export function ivlText(ivl) {
  if (!ivl) return '';
  if (ivl.min != null) return ivl.min < 60 ? `${ivl.min}m` : `${Math.round(ivl.min / 60)}h`;
  const d = ivl.days;
  if (d < 30) return `${d}d`;
  if (d < 365) return `${(d / 30).toFixed(d < 300 ? 1 : 0).replace(/\.0$/, '')}mo`;
  return `${(d / 365).toFixed(1).replace(/\.0$/, '')}y`;
}

// Drawing result -> suggested grade.
// Show me used, or 3+ strokes needed another try = Again; Hint or 1-2 strokes retried = Hard; clean = Good.
// Easy is never suggested — only chosen by hand.
export function gradeFromDrawing({ mistakes, hinted, revealed }) {
  if (revealed || mistakes >= 3) return 1;
  if (hinted || mistakes >= 1) return 2;
  return 3;
}
