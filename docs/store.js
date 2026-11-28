// Books live in IndexedDB (they're big); flags and progress live in localStorage (small).

const DB_NAME = 'kanji-reader';
let dbp = null;
function db() {
  if (!dbp) dbp = new Promise((res, rej) => {
    const r = indexedDB.open(DB_NAME, 1);
    r.onupgradeneeded = () => r.result.createObjectStore('books', { keyPath: 'id' });
    r.onsuccess = () => res(r.result);
    r.onerror = () => rej(r.error);
  });
  return dbp;
}
async function tx(mode, fn) {
  const d = await db();
  return new Promise((res, rej) => {
    const t = d.transaction('books', mode);
    const out = fn(t.objectStore('books'));
    t.oncomplete = () => res(out && 'result' in out ? out.result : out);
    t.onerror = () => rej(t.error);
  });
}
export const books = {
  all: () => tx('readonly', s => s.getAll()),
  get: id => tx('readonly', s => s.get(id)),
  put: b => tx('readwrite', s => s.put(b)),
  del: id => tx('readwrite', s => s.delete(id)),
};
// Ask the browser not to evict our storage (books + progress).
try { navigator.storage?.persist?.(); } catch {}

const KEY = 'kanji-reader.v1';
let state = { flags: {}, lastBook: null, zoom: 1, textMode: false, textSize: 22 };
try { Object.assign(state, JSON.parse(localStorage.getItem(KEY) || '{}')); } catch {}
export function save() { try { localStorage.setItem(KEY, JSON.stringify(state)); } catch {} }
export const S = state;

// ---- flags + spaced repetition ----
const DAY = 864e5;
const INTERVALS = [0, 1, 3, 7, 14, 30, 60, 120]; // days, by box

export function isFlagged(ch) { return !!state.flags[ch]; }
export function flag(ch, ctx, bookName) {
  if (state.flags[ch]) return;
  state.flags[ch] = { added: Date.now(), ctx: ctx || '', book: bookName || '', box: 0, due: Date.now(), reps: 0 };
  save();
}
export function unflag(ch) { delete state.flags[ch]; save(); }
export function toggleFlag(ch, ctx, bookName) { isFlagged(ch) ? unflag(ch) : flag(ch, ctx, bookName); return isFlagged(ch); }
export function isDue(ch) { const f = state.flags[ch]; return !!f && f.due <= Date.now(); }
export function dueList() {
  return Object.entries(state.flags).filter(([, f]) => f.due <= Date.now())
    .sort((a, b) => a[1].due - b[1].due).map(([c]) => c);
}
// mistakes = strokes that needed more than one try; usedHelp = hint/show-me pressed
export function review(ch, mistakes, usedHelp) {
  const f = state.flags[ch]; if (!f) return;
  f.reps++;
  if (!usedHelp && mistakes === 0) f.box = Math.min(f.box + 1, INTERVALS.length - 1);
  else if (!usedHelp && mistakes <= 1) f.box = Math.max(f.box, 1);
  else f.box = 0;
  f.due = Date.now() + INTERVALS[f.box] * DAY - 60e3;
  if (f.box === 0) f.due = Date.now() + 10 * 60e3; // missed: back in 10 minutes
  save();
}
