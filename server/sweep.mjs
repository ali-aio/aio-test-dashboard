// The cycle sweep: the server-side twin of topUp() in index.html. Pulls /history for every
// device in the group, runs the shared detector, and merges the result into data/topup.json
// (same shape the browser used to cache in localStorage: { at, devices: { serial: {
// cycles, interrupted, charges, thermal } } }).
//
// Window: the last 14 days, extended back to the previous sweep (or the static import)
// with 3 days of overlap, so nothing is missed if the server was down for a while.
// Cycles that start before the window are carried over from the previous file, cycles
// inside it are re-detected, so the two never overlap (they are keyed by start time).
import fs from 'node:fs';
import path from 'node:path';
import { detectCycles, normalize } from '../shared/cycles.js';
import { appendReadings } from '../src/lib/mdmTrack.js';
import { resampleRun, curveKey, spanRun, spanKey, partRun, partKey } from '../src/lib/curves.js';
import { testType, windowOn } from '../src/lib/plan.js';
import { extendLedger } from '../src/lib/drainAge.js';
import { extendSlots, SLOT } from '../src/lib/drainHours.js';
import { buildAutoPlan } from './autoplan.mjs';
import { compactSpans, mergeSpans } from '../src/lib/hostApp.js';
import { keepDevice, normDevices, noteVenue } from '../src/lib/device.js';
import { chargeSegments, thermalStats } from '../shared/profile.js';

const H = 3600e3, DAY = 24 * H, CHUNK = 7 * DAY;
// The MDM keeps one reading per check-in (about every 3 min); 60 s spacing returns every one of
// them, the same readings the MDM's own screen shows. The last RECENT_DAYS (running and recent
// cycles: start/end times, peaks) are read at that full detail; older days, re-read on every
// sweep only to keep the window continuous, at 10 min so a sweep stays a few MB.
const OPTS = { offlineMin: 45, intervalSec: 600, recentIntervalSec: 60, recentDays: 3 };

function readJson(file) { try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch (e) { return null; } }
export function loadTopup(root, group) { const t = readJson(path.join(root, 'data', 'topup.json')); return t && t.group === group ? t : null; }

async function history(get, serial, from, to, iv = OPTS.intervalSec) {
  const out = [];
  for (let s = from; s < to; s += CHUNK) {
    const e = Math.min(s + CHUNK, to);
    out.push(...await get(`/api/v1/devices/${encodeURIComponent(serial)}/history?start=${new Date(s).toISOString()}&end=${new Date(e).toISOString()}&interval_sec=${iv}`));
  }
  return out;
}
// older days at 10 min, the recent ones at every check-in
async function sweepHistory(get, serial, from, to) {
  const cut = Math.max(from, to - OPTS.recentDays * DAY);
  return [...(cut > from ? await history(get, serial, from, cut) : []), ...await history(get, serial, cut, to, OPTS.recentIntervalSec)];
}
async function mapLimit(items, limit, fn) {
  const results = new Array(items.length); let next = 0;
  await Promise.all(new Array(Math.min(limit, items.length)).fill(0).map(async () => { while (next < items.length) { const i = next++; results[i] = await fn(items[i]).then(v => ({ ok: true, v }), e => ({ ok: false, e })); } }));
  return results;
}

// `get(url)` is the shared MDM client (server/mdm.mjs) — limiter + cache live there, not here.
export async function sweep({ base, group, root, get, plan, log = () => {} }) {
  const now = Date.now();
  const seed = readJson(path.join(root, 'data', 'cycles.json')), HIST = seed && seed.group === group ? seed.devices : {};
  const prev = loadTopup(root, group), PREV = prev ? prev.devices : {};
  const anchor = prev ? prev.at : seed && seed.group === group ? Date.parse(seed.generatedAt) : now;
  const from = Math.min(anchor - 3 * DAY, now - 14 * DAY);
  // the lab's own device list (LAB_SERIALS), whatever MDM group each is in; `group` stays only as the data files' label
  const all = normDevices(await get('/api/v1/devices')); noteVenue(all);
  const devices = all.filter(keepDevice);
  // 19 Nov 2026, 15:05: the MDM answered once with no devices, the sweep saved an empty file, and every cycle older than the
  // 14-day window (6 Oct – 5 Nov) was lost. An answer with no lab device is a failed sweep: the previous file stays.
  if (!devices.length) throw new Error('the MDM listed no lab devices; keeping the previous data');
  log(`${devices.length} devices in "${group}", history since ${new Date(from).toISOString()}`);
  recordLifetime(root, group, devices, now, log);

  const out = {}, failed = [];
  const results = await mapLimit(devices, 3, async d => {
    const serial = d.serial_number;
    const rows = normalize(await sweepHistory(get, serial, from, now)), res = detectCycles(rows, { nowMs: now, offlineMin: OPTS.offlineMin });
    const h = HIST[serial] || {}, p = PREV[serial] || {};
    const lastC = h.cycles?.length ? h.cycles[h.cycles.length - 1].end : from, lastI = h.interrupted?.length ? h.interrupted[h.interrupted.length - 1].end : from;
    const keep = list => (list || []).filter(x => x.start < from);
    const cycles = [...keep(p.cycles), ...res.cycles.filter(x => x.start >= from && x.start >= lastC)];
    const interrupted = [...keep(p.interrupted), ...res.interrupted.filter(x => x.start >= from && x.start >= lastI)];
    const thermal = { ...(p.thermal || {}) };
    [...res.cycles, ...(h.cycles || []).filter(c => c.start >= from)].forEach(c => { const t = thermalStats(rows, c.start, c.end); if (t) thermal[c.start] = t; });
    const charges = [...keep(p.charges), ...chargeSegments(rows).filter(x => x.start >= from)];
    return [serial, { cycles, interrupted, charges, thermal, lastSeen: rows.length ? rows[rows.length - 1].timestamp : null, samples: rows.length }];
  });
  results.forEach((r, i) => {
    const serial = devices[i].serial_number;
    if (r.ok) out[serial] = r.v[1];
    else { failed.push(serial); if (PREV[serial]) out[serial] = PREV[serial]; log(`${serial}: ${r.e.message}`); }
  });
  if (devices.length && failed.length === devices.length) throw new Error(`every device failed, e.g. ${serialMsg(results)}`);
  // a device the MDM left out of this answer keeps what was stored for it (it is still a lab device; its cycles are its record)
  for (const [serial, v] of Object.entries(PREV)) if (!out[serial] && keepDevice({ serial_number: serial })) { out[serial] = v; log(`${serial}: not in the MDM's list this time, kept its stored cycles`); }

  const file = { at: now, group, source: base, from, method: { ...OPTS, rule: 'full (>=95%, off charger) -> last reading <5% -> no check-in for offlineMin' }, failed, devices: out };
  const target = path.join(root, 'data', 'topup.json'), tmp = target + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(file)); fs.renameSync(tmp, target);
  const cycles = Object.values(out).reduce((a, d) => a + d.cycles.length, 0);
  log(`done in ${Math.round((Date.now() - now) / 1000)}s: ${cycles} cycles since the import across ${Object.keys(out).length} devices${failed.length ? `, ${failed.length} failed (kept previous)` : ''}`);
  await buildCurves({ root, devices: devices.map(d => d.serial_number), topup: out, get, log });
  await buildDrops({ root, group, devices, get, now, log });
  await buildHours({ root, group, devices, get, now, log });
  // whether the host app (the ads) was on screen; a failure here never fails the sweep
  try { await buildHostApp({ root, group, devices, get, now, log }); } catch (e) { log(`host app timelines failed: ${e.message}`); }
  // which test each bench ran, into the shared plan (marked Auto); a failure here never fails the sweep
  try { await buildAutoPlan({ root, group, devices, get, plan, now, log }); } catch (e) { log(`auto plan failed: ${e.message}`); }
  return { at: now, devices: Object.keys(out).length, cycles, failed };
}
const serialMsg = results => results.find(r => !r.ok)?.e.message;

// Each device's host-app timeline (src/lib/hostApp.js): the MDM keeps it from 17 Oct 2026 and serves
// up to 30 days at once, so the first sweep reads 30 days and later ones the last 7, merged into
// data/hostapp.json (our own gitignored file; kept 120 days). Reads from the MDM only.
const HOSTAPP_KEEP = 120 * DAY;
export async function buildHostApp({ root, group, devices, get, now = Date.now(), log = () => {} }) {
  const target = path.join(root, 'data', 'hostapp.json'), tmp = target + '.tmp';
  const old = readJson(target), file = old && old.group === group && old.v === 1 ? old : { v: 1, group, devices: {} };
  let n = 0, failed = 0;
  await mapLimit(devices, 3, async d => {
    const sn = d.serial_number, had = file.devices[sn];
    try {
      const t = await get(`/api/v1/devices/${encodeURIComponent(sn)}/role-app?range=${had ? '7d' : '30d'}`);
      file.devices[sn] = { pkg: t.package || had?.pkg || null, spans: mergeSpans(had?.spans, compactSpans(t.spans), now - HOSTAPP_KEEP) };
      n++;
    } catch (e) { failed++; }
  });
  file.at = now;
  fs.writeFileSync(tmp, JSON.stringify(file)); fs.renameSync(tmp, target);
  log(`host app timelines: ${n} devices${failed ? `, ${failed} failed (kept previous)` : ''}`);
}

// Record every device's MDM lifetime counter (discharge_total_pct) on each sweep, so the
// dashboard can turn it into cycles per run, test and day — the API only ever reports the
// current total. Written first, before the slow history fetch, so a failed sweep still
// keeps the reading. Our own file (gitignored, like topup.json); nothing goes to the MDM.
function recordLifetime(root, group, devices, now, log) {
  try {
    const target = path.join(root, 'data', 'lifetime.json'), tmp = target + '.tmp';
    const next = appendReadings(readJson(target), group, devices, now);
    fs.writeFileSync(tmp, JSON.stringify(next)); fs.renameSync(tmp, target);
    log(`lifetime counter recorded for ${Object.keys(next.devices).length} devices`);
  } catch (e) { log(`lifetime counter not recorded: ${e.message}`); }
}

// Per-run curves (src/lib/curves.js) for every run the dashboard knows about — the static
// import and the sweep, matched by serial — so charts can draw runs older than the browser's
// 7-day history window. Each run's readings are fetched from the MDM once; neighbouring
// runs share one fetch. A run whose readings do not cover it is stored as 0 so it is not
// fetched again on every sweep. Saved after each device, so an interrupted first backfill
// keeps what it got. Our own gitignored file; reads from the MDM only.
export async function buildCurves({ root, devices, topup, get, log = () => {} }) {
  const target = path.join(root, 'data', 'curves.json'), tmp = target + '.tmp';
  const file = readJson(target) || { v: 1, curves: {} };
  const seed = readJson(path.join(root, 'data', 'cycles.json'));
  const save = () => { file.at = Date.now(); fs.writeFileSync(tmp, JSON.stringify(file)); fs.renameSync(tmp, target); };
  let made = 0, none = 0, calls = 0;
  await mapLimit(devices, 3, async serial => {
    const h = seed?.devices?.[serial] || {}, t = topup?.[serial] || {};
    const runs = [...(h.cycles || []), ...(h.interrupted || []), ...(t.cycles || []), ...(t.interrupted || [])]
      .filter(c => !(curveKey(serial, c.start) in file.curves)).sort((a, b) => a.start - b.start);
    if (!runs.length) return;
    // runs less than a day apart share one history fetch
    const ranges = [];
    for (const c of runs) {
      const r = ranges[ranges.length - 1];
      if (r && c.start - r.end < DAY) { r.end = Math.max(r.end, c.end); r.runs.push(c); }
      else ranges.push({ start: c.start, end: c.end, runs: [c] });
    }
    for (const r of ranges) {
      // every check-in, so a run's curve and peaks are the MDM's own readings
      const rows = normalize(await history(get, serial, r.start - 30 * 60e3, r.end + 30 * 60e3, OPTS.recentIntervalSec));
      calls += Math.ceil((r.end - r.start + 60 * 60e3) / CHUNK);
      for (const c of r.runs) {
        const curve = resampleRun(rows, c.start, c.end);
        file.curves[curveKey(serial, c.start)] = curve || 0;
        curve ? made++ : none++;
      }
    }
    save();
  });
  // a finished cycle of a `span` test (Reproducing Boot Loop): each device's whole time in it, kept beside the curves, as the browser's
  // readings only reach back 7 days. Stored once, 1 h after the cycle's end; 0 = no readings, not asked again.
  const decls = Object.values(readJson(path.join(root, 'data', 'plan.json'))?.groups || {}).flatMap(g => g.decls || []);
  for (const decl of decls.filter(x => testType(x.testType)?.span && x.group?.kind === 'serials')) {
    const { startMs, endMs } = windowOn(decl.from, decl);
    if (Date.now() < endMs + 3600e3) continue;
    for (const serial of (decl.group.serials || []).filter(s => devices.includes(s) && !(spanKey(decl.id, s) in file.curves))) {
      const rows = normalize(await history(get, serial, startMs, endMs, OPTS.recentIntervalSec));
      const run = spanRun(rows, startMs, endMs), curve = run && resampleRun(rows, run.start, run.end);
      file.curves[spanKey(decl.id, serial)] = run || 0;
      if (run) file.curves[curveKey(serial, run.start)] = curve || 0;
      run ? made++ : none++;
      save();
    }
  }
  // a device a finished planned discharge cycle lists, whose run didn't start full (the detector has none): its run in that cycle
  // (src/lib/curves.js partRun), kept like a span run — the user, 24 Nov 2026: such devices stay in the cycle when it is viewed later.
  // Once, 1 h after the cycle's end, for cycles that ended in the last 30 days; 0 = nothing to keep.
  for (const decl of decls.filter(x => { const tt = testType(x.testType); return tt && !tt.span && tt.expect !== 'charge' && x.group?.kind === 'serials'; })) {
    const { startMs, endMs } = windowOn(decl.from, decl);
    if (Date.now() < endMs + 3600e3 || Date.now() - endMs > 30 * DAY) continue;
    for (const serial of (decl.group.serials || []).filter(s => devices.includes(s) && !(partKey(decl.id, s) in file.curves))) {
      const t = topup?.[serial] || {};
      if ([...(t.cycles || []), ...(t.interrupted || [])].some(c => c.start >= startMs - 2 * 3600e3 && c.start <= endMs)) { file.curves[partKey(decl.id, serial)] = 0; continue; }
      const rows = normalize(await history(get, serial, startMs - 30 * 60e3, endMs, OPTS.recentIntervalSec));
      const run = partRun(rows, startMs - 30 * 60e3, endMs), curve = run && resampleRun(rows, run.start, run.end);
      file.curves[partKey(decl.id, serial)] = run || 0;
      if (run) file.curves[curveKey(serial, run.start)] = curve || 0;
      run ? made++ : none++;
      save();
    }
  }
  if (made || none) log(`curves: ${made} runs drawn, ${none} without full readings, ~${calls} history calls`);
  return { made, none };
}
// The drop ledger (src/lib/drainAge.js): every percentage point each device has drained,
// summed from its first reading, so the dashboard can tell a device's lifetime battery cycles
// on any past day (today's MDM counter less what drained since) — drain rate by battery age.
// The first sweep reads each device's whole history once (10-min spacing: checked against
// every check-in, 79.91 vs 79.97 cycles over five months); later sweeps only the readings
// since the last one counted. The anchor is the MDM counter read by this sweep.
// Our own gitignored file; reads from the MDM only.
const HISTORY_FROM = Date.parse('2025-01-01T00:00:00Z');
export async function buildDrops({ root, group, devices, get, now = Date.now(), log = () => {} }) {
  const target = path.join(root, 'data', 'drops.json'), tmp = target + '.tmp';
  const old = readJson(target), file = old && old.group === group && old.v === 1 ? old : { v: 1, group, devices: {} };
  const save = () => { file.at = Date.now(); fs.writeFileSync(tmp, JSON.stringify(file)); fs.renameSync(tmp, target); };
  let built = 0, extended = 0;
  await mapLimit(devices, 3, async d => {
    const sn = d.serial_number, had = file.devices[sn];
    let from = had?.last ? had.last[0] - H : null;
    if (from == null) {
      // where the history starts: one call at a day's spacing
      const days = await get(`/api/v1/devices/${encodeURIComponent(sn)}/history?start=${new Date(HISTORY_FROM).toISOString()}&end=${new Date(now).toISOString()}&interval_sec=86400`);
      const first = days.filter(r => !r.empty).map(r => Date.parse(r.sample_at || r.timestamp)).sort((a, b) => a - b)[0];
      if (!first) return;
      from = first - DAY;
    }
    const rows = (await history(get, sn, from, now)).filter(r => !r.empty)
      .map(r => [Date.parse(r.sample_at || r.timestamp), r.battery_pct]).sort((a, b) => a[0] - b[0]);
    const led = extendLedger(had, rows);
    if (typeof d.discharge_total_pct === 'number') led.anchor = [now, d.discharge_total_pct];
    file.devices[sn] = led;
    had ? extended++ : built++;
    if (!had) save(); // a first build is slow: keep each device as it lands
  });
  save();
  log(`drop ledger: ${built} built from the whole history, ${extended} extended`);
}

// Each device's time off the charger in 15-minute slots (src/lib/drainHours.js): drop, minutes on
// battery, minutes with a load on the pad, battery temperature — so drain by battery age can be split
// by load (a phone left on the pad for 20 min counts), ads (from the test) and temperature. Same
// pattern as the drop ledger: the whole history once, readings every 5 min (from where the ledger
// says it starts), then the last 2 h onward on each sweep. Our own gitignored file; reads from the
// MDM only. v 2 = 15-min slots (v 1 was hours: rebuilt).
const SLOT_IV = 300;
export async function buildHours({ root, group, devices, get, now = Date.now(), log = () => {} }) {
  const target = path.join(root, 'data', 'hours.json'), tmp = target + '.tmp';
  // v 4: a load only for wlc_status 1 — 2 is a load misplaced, not charged (25 Nov 2026). v 3: a load only for wlc_status > 0 and not on a lone reading (src/lib/pad.js, 26 Oct 2026); an older
  // file is rebuilt from the whole history on the next sweep
  const old = readJson(target), file = old && old.group === group && old.v === 4 ? old : { v: 4, slotMin: SLOT / 60e3, group, devices: {} };
  const drops = readJson(path.join(root, 'data', 'drops.json'))?.devices || {};
  const save = () => { file.at = Date.now(); fs.writeFileSync(tmp, JSON.stringify(file)); fs.renameSync(tmp, target); };
  let built = 0, extended = 0;
  await mapLimit(devices, 3, async d => {
    const sn = d.serial_number, had = file.devices[sn];
    // re-read from a whole slot, so the first rebuilt slot is complete
    const from = had?.upto ? Math.floor((had.upto - 2 * H) / SLOT) * SLOT : drops[sn]?.from ? drops[sn].from - H : null;
    if (from == null) return;
    const rows = await history(get, sn, from, now, SLOT_IV);
    file.devices[sn] = { upto: now, h: extendSlots(had?.h, rows) };
    had ? extended++ : built++;
    if (!had) save();
  });
  save();
  log(`15-min slots: ${built} built from the whole history, ${extended} extended`);
}
