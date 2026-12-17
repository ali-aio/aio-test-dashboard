// A WLC on / off pattern for a simulated restaurant day (the user, 17 Dec 2026: the lab's sheet
// restaurant_random_log_seed20261019 — a 5W WLC tester on 14 pads, load on for single 15-min slots at random times,
// 3 h in all over 10:00 → 21:30, then none until 04:00). Today's WLC card → "Random pattern…" draws one (or reads a
// lab sheet) and the lab laptop runs it as timed WLC on / off jobs (server/appSchedule.mjs, one `pattern` per run).
// Times here are minutes from the start; `steps` turns them into clock times.

/** A seeded random number generator (mulberry32): the same seed always gives the same pattern. */
export function rng(seed) {
  let a = 0; for (const c of String(seed)) a = (Math.imul(a, 31) + c.charCodeAt(0)) | 0;
  return () => { a = (a + 0x6D2B79F5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}

const GRID = 15;
/** Random loads: `loadMin` in all, each `each` min long (or 'mix' = 15 / 30 / 45 at random), at least `gapMin` apart,
 *  all inside the first `untilMin` minutes; the first load starts at 0 (WLC on at the start, like the sheet).
 *  → [{ on, off }] in minutes, or null when they can't fit. */
export function randomPattern({ untilMin, loadMin, each = 15, gapMin = 30, seed = 1 }) {
  const r = rng(seed);
  const total = Math.round(loadMin / GRID) * GRID;
  if (!(total > 0) || !(untilMin > 0)) return null;
  const pieces = []; let left = total;
  while (left > 0) { let d = each === 'mix' ? [15, 30, 45][Math.floor(r() * 3)] : +each; d = Math.min(d, left); pieces.push(d); left -= d; }
  const gap = Math.max(0, Math.round(gapMin / GRID) * GRID);
  const need = total + gap * (pieces.length - 1);
  if (need > untilMin) return null;
  // the spare time (on the 15-min grid) shared out at random between the loads, none before the first
  const free = Math.floor((untilMin - need) / GRID);
  // shared out by random weights (exponential = evenly random spacing): gaps between loads are 1 … n-1, 0 is after
  // the last load (left unused) — uneven, like the lab's own sheet, not a near-even multinomial
  const w = pieces.map(() => -Math.log(1 - r())), sum = w.reduce((a, b) => a + b, 0);
  const units = w.map(x => Math.floor(x / sum * free));
  for (let rest = free - units.reduce((a, b) => a + b, 0); rest > 0; rest--) units[Math.floor(r() * units.length)]++;
  const out = []; let t = 0;
  pieces.forEach((d, i) => { if (i) t += gap + units[i] * GRID; out.push({ on: t, off: t + d }); t += d; });
  return out;
}

/** "10:00 AM", "4:15 pm", "22:15", an Excel day fraction (0.4166…) or a Date → minutes after midnight, else null. */
export function clockMin(v) {
  if (v == null || v === '') return null;
  if (v instanceof Date) return v.getHours() * 60 + v.getMinutes();
  if (typeof v === 'number' || /^\d*\.\d+$|^0$/.test(String(v).trim())) { const f = +v % 1; return Math.round(f * 1440) % 1440; }
  const m = String(v).trim().match(/^(\d{1,2})[:.](\d{2})(?::\d{2})?\s*([AaPp])?\.?[Mm]?\.?$/);
  if (!m) return null;
  let h = +m[1]; const min = +m[2];
  if (m[3]) { const pm = /p/i.test(m[3]); if (h === 12) h = 0; if (pm) h += 12; }
  return h < 24 && min < 60 ? h * 60 + min : null;
}

const loaded = v => { const s = String(v ?? '').trim().toLowerCase(); return !!s && !/^(no\s*load|none|no|off|-|0)$/.test(s); };
/** Merge back-to-back load slots into one on / off. slots: [{ t (min from start), load }] in time order. */
function spans(slots, slotMin) {
  const out = [];
  for (const s of slots) {
    if (!s.load) continue;
    const last = out[out.length - 1];
    if (last && last.off === s.t) last.off = s.t + slotMin; else out.push({ on: s.t, off: s.t + slotMin });
  }
  return out;
}

/** The lab's sheet (rows of cells, first row the headings: Serial No, Clock Time, Load Type, …) →
 *  { serials, startMin, lenMin, slotMin, patterns: { serial: [{ on, off }] }, same } or { error }. */
export function parseSheet(rows) {
  if (!rows?.length) return { error: 'The sheet is empty.' };
  const head = rows[0].map(h => String(h ?? '').trim().toLowerCase());
  const col = (...names) => head.findIndex(h => names.some(n => h.includes(n)));
  const cS = col('serial'), cT = col('clock', 'time'), cL = col('load type', 'load');
  if (cS < 0 || cT < 0 || cL < 0) return { error: 'Need columns for the serial, the clock time and the load (e.g. "Serial No", "Clock Time", "Load Type").' };
  const by = new Map();
  for (const r of rows.slice(1)) {
    const sn = String(r[cS] ?? '').trim(), t = clockMin(r[cT]);
    if (!sn || t == null) continue;
    if (!by.has(sn)) by.set(sn, []);
    by.get(sn).push({ clock: t, load: loaded(r[cL]) });
  }
  if (!by.size) return { error: 'No rows with a serial and a time.' };
  let startMin = null, slotMin = null, lenMin = 0;
  const patterns = {};
  for (const [sn, list] of by) {
    // clock times in sheet order; past midnight they go on into the next day
    let day = 0, prev = null;
    const slots = list.map(x => { if (prev != null && x.clock < prev) day++; prev = x.clock; return { abs: x.clock + day * 1440, load: x.load }; });
    const s0 = slots[0].abs;
    if (startMin == null) startMin = s0 % 1440;
    const steps = slots.slice(1).map((x, i) => x.abs - slots[i].abs).filter(d => d > 0);
    const step = steps.length ? steps.sort((a, b) => a - b)[Math.floor(steps.length / 2)] : 15;
    slotMin = slotMin ?? step;
    patterns[sn] = spans(slots.map(x => ({ t: x.abs - s0, load: x.load })), step);
    // the last row is the cycle's end (the sheet's 04:00), unless a load runs past it
    const lastLoad = patterns[sn].length ? patterns[sn][patterns[sn].length - 1].off : 0;
    lenMin = Math.max(lenMin, slots[slots.length - 1].abs - s0, lastLoad);
  }
  const keys = Object.keys(patterns);
  const same = keys.every(k => JSON.stringify(patterns[k]) === JSON.stringify(patterns[keys[0]]));
  return { serials: keys, startMin, lenMin, slotMin, patterns, same };
}

/** Full serials (AT070AABU00089) from what a sheet has ("AT070AABU00089", "00089", "89"). */
export const sheetSerial = s => { const v = String(s || '').trim().toUpperCase(); return /^\d{1,5}$/.test(v) ? `AT070AABU${v.padStart(5, '0')}` : v; };

/** patterns { serial: [{ on, off }] } + the start (ms) → timed jobs [{ action: wlc_on|wlc_off, at, serials }], oldest
 *  first, devices switched at the same moment in one job. A device whose load reaches the end is switched off there. */
export function steps(patterns, startMs) {
  const m = new Map();
  const add = (action, min, sn) => { const k = `${min}|${action}`; if (!m.has(k)) m.set(k, { action, at: startMs + min * 60e3, serials: [] }); m.get(k).serials.push(sn); };
  for (const [sn, list] of Object.entries(patterns)) for (const x of list) { add('wlc_on', x.on, sn); add('wlc_off', x.off, sn); }
  // off before on at the same moment (one device's load ends as another's starts)
  return [...m.values()].sort((a, b) => a.at - b.at || (a.action === 'wlc_off' ? -1 : 1));
}

const hm = min => { const x = ((Math.round(min) % 1440) + 1440) % 1440; return `${String(Math.floor(x / 60)).padStart(2, '0')}:${String(x % 60).padStart(2, '0')}`; };
export const fmtMin = m => (m >= 60 ? `${Math.floor(m / 60)} h${m % 60 ? ` ${m % 60} min` : ''}` : `${m} min`);
export const loadOf = list => list.reduce((a, x) => a + x.off - x.on, 0);
/** "10:00–10:15, 11:15–11:30, …" at clock times. */
export const spansText = (list, startMin) => list.map(x => `${hm(startMin + x.on)}–${hm(startMin + x.off)}`).join(', ');
export { hm as clockText };

/** The cycle note for the Restaurant Scenario entry: where the pattern came from, the times, the load, the devices. */
export function patternNote({ source, patterns, startMin, lenMin, by }) {
  const keys = Object.keys(patterns), first = patterns[keys[0]] || [];
  const same = keys.every(k => JSON.stringify(patterns[k]) === JSON.stringify(first));
  const short = sn => sn.replace(/^AT070AABU/, '');
  const lines = [`WLC pattern (${source}), set on the lab laptop${by ? ` by ${by}` : ''}. Cycle ${hm(startMin)} → ${hm(startMin + lenMin)}.`];
  if (same) lines.push(`WLC on: ${spansText(first, startMin)} — ${first.length} loads, ${fmtMin(loadOf(first))} in all; WLC off otherwise. Devices: ${keys.map(short).join(', ')}.`);
  else for (const k of keys) lines.push(`${short(k)}: WLC on ${spansText(patterns[k], startMin)} (${fmtMin(loadOf(patterns[k]))})`);
  return lines.join('\n');
}
