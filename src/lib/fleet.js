// Fleet store — all the loading and deriving, with no React in it (the same split T7
// uses: src/lib is plain JS, the components only read it). A tiny subscribe/snapshot
// surface lets React bind to it with useSyncExternalStore.
//
// History = data/cycles.json (the one-off static import) + everything since, which comes
// from the backend's sweep (data/topup.json) or, served without the backend, from a
// per-browser top-up cached for 6 h. Live state = /testdata/devices, polled every 30 s.
import { mergeHostApp } from './hostApp.js';
import { fetchDevices, fetchHostApp, fetchHistoryRange, mapLimit, detectBackend, hasConfig, scopeGroup } from './data.js';
import { detectCycles, aggregate, reclassify, loadOpts, dedupeOverlapping } from './cycles.js';
import { batteryHealth, chargeSegments, thermalStats } from './profile.js';
import { loadRuns, normalize } from './runs.js';
import { keepDevice } from './device.js';

const H = 3600e3, DAY = 24 * H;

export const GROUP = scopeGroup() || 'Test Cycles';
const TOPKEY = `histTopup:v3:${GROUP}`;

const state = {
  DEV: [], GONE: [], DMAP: new Map(), allCycles: [], runs: [], cycleRun: new Map(),
  meta: null, server: null, ready: false, error: null, opts: loadOpts(), backend: false, seed: null, sweep: null, readings: null, curves: null, drops: null, hours: null, sheetRuns: null,
  hostAppNow: null, hostAppAt: 0, // serial -> the host-app list row (state now), refreshed every minute
  parts: {}, // each data file's load: { state: 'loading' | 'ok' | 'missing' | 'error', tries, err } (see loadPart)
};
let snapshot = { ...state }, HIST = {}, TOP = {}, local = loadRuns(GROUP);
const subs = new Set();
const bump = () => { snapshot = { ...state, at: Date.now() }; subs.forEach(f => f()); };

export const subscribe = f => { subs.add(f); return () => subs.delete(f); };
export const getSnapshot = () => snapshot;
export const device = serial => state.DMAP.get(serial) || null;
export const setOpts = o => { state.opts = o; derive(); bump(); };

const stub = serial => ({ serial, tag: serial.slice(-5), snap: null, cycles: [], interrupted: [], charges: [], health: null, agg: aggregate([[]]), lastCycle: null });

function setDevices(rows) {
  const old = state.DMAP; state.DMAP = new Map();
  state.DEV = rows.map(r => { const d = old.get(r.serial_number) || stub(r.serial_number); d.snap = r; state.DMAP.set(d.serial, d); return d; })
    .sort((a, b) => a.serial < b.serial ? -1 : 1);
}

// Rebuild everything derived from history: per-device aggregates and the runs list. Past
// runs are recovered from history (>= 6 devices starting a counted cycle within 2 h),
// except where a run started from this dashboard already covers that time.
function derive() {
  const O = state.opts;
  // Lab devices the MDM no longer lists but whose cycles we keep (the user, 1 Dec 2026: 00875, silent since 12 Oct 2026,
  // gone from the MDM's device list, was missing from the search): a device with no live row (snap null), kept out of
  // DEV so Today, the bell and the live tiles never count it, but in DMAP, the search and the history.
  const live = new Set(state.DEV.map(d => d.serial));
  state.GONE = [...new Set([...Object.keys(HIST), ...Object.keys(TOP)])].filter(sn => !live.has(sn) && keepDevice({ serial: sn }))
    .sort().map(sn => { const d = state.DMAP.get(sn) || stub(sn); state.DMAP.set(sn, d); return d; });
  for (const d of [...state.DEV, ...state.GONE]) {
    const h = HIST[d.serial] || {}, t = TOP[d.serial] || {};
    ({ cycles: d.cycles, interrupted: d.interrupted } = reclassify([...(h.cycles || []), ...(t.cycles || [])], [...(h.interrupted || []), ...(t.interrupted || [])], O));
    d.cycles = dedupeOverlapping(d.cycles); // the import and the sweep can both hold the same run
    const th = t.thermal || {}; d.cycles.forEach(c => { if (th[c.start]) c.thermal = th[c.start]; });
    d.charges = t.charges || []; d.health = batteryHealth(d.cycles);
    d.agg = aggregate([d.cycles]); d.lastCycle = d.cycles[d.cycles.length - 1] || null;
  }
  state.allCycles = [...state.DEV, ...state.GONE].flatMap(d => d.cycles);
  state.cycleRun = new Map();
  const ev = state.DEV.flatMap(d => d.cycles.map(c => ({ d, c }))).sort((a, b) => a.c.start - b.c.start), clusters = [];
  let cur = null;
  for (const e of ev) { if (cur && e.c.start - cur.t0 <= 2 * H && !cur.items.some(i => i.d === e.d)) cur.items.push(e); else clusters.push(cur = { t0: e.c.start, items: [e] }); }
  const recovered = []; let n = 0;
  for (const c of clusters) {
    if (c.items.length < 6) continue;
    const mine = local.find(r => Math.abs(r.startedAt - c.t0) < 3 * H);
    if (mine) { c.items.forEach(x => state.cycleRun.set(x.c, mine.id)); continue; }
    const id = 'R-' + String(++n).padStart(3, '0');
    recovered.push({ id, name: 'Test cycle', startedAt: c.t0, endedAt: Math.max(...c.items.map(x => x.c.end)), status: 'complete', historical: true,
      devices: c.items.map(({ d, c }) => ({ serial: d.serial, state: 'done', cycle: c })).sort((a, b) => a.serial < b.serial ? -1 : 1) });
    c.items.forEach(x => state.cycleRun.set(x.c, id));
  }
  state.runs = [...local, ...recovered].sort((a, b) => b.startedAt - a.startedAt);
}

// Cycles detected since the static import. Preferred source: data/topup.json, written by
// the backend sweep and shared by every browser; otherwise one /history call per device.
async function topUpFromServer(force) {
  try {
    if (force) { const r = await fetch('/api/sweep', { method: 'POST' }); state.server = await r.json(); if (!r.ok) throw new Error(state.server.lastError || r.statusText); }
    else if (!state.server) { const r = await fetch('/api/status', { cache: 'no-store' }); if (!r.ok) return false; state.server = await r.json(); }
    const r = await fetch('/data/topup.json', { cache: 'no-store' });
    if (!r.ok) { if (state.server.sweeping) { setTimeout(() => topUpFromServer(false).catch(() => {}), 30e3); return true; } return !!state.server.lastError; }
    const t = await r.json();
    // Same rule as the static import: merge per device, not per group label. The sweep may
    // be scoped to a different group than this browser; whatever devices it covers that are
    // also in scope here are still this device's own history. Anything it does not cover
    // falls through to the in-browser top-up below.
    const covered = state.DEV.filter(d => t.devices?.[d.serial]).length;
    state.sweep = { group: t.group, covered, fleet: state.DEV.length };
    if (!covered) return false;
    TOP = t.devices; await loadReadings(); derive(); bump(); return true;
  } catch (e) { if (force) throw e; return false; }
}
// The MDM counter recorded by the sweep (src/lib/mdmTrack.js). Optional: without it every
// split figure falls back to a run count.
// The data files the sweep writes, each loaded on its own: url, what to keep from it, and what the
// page calls it while it loads ("Loading battery curves…").
//   readings  — the MDM counter recorded by the sweep (src/lib/mdmTrack.js); without it every
//               split figure falls back to a run count
//   curves    — per-run curves (src/lib/curves.js), so every run back to the start can be drawn
//   drops     — the drop ledger (src/lib/drainAge.js): battery cycles at any past moment
//   hours     — each device's 15-min slots off the charger (src/lib/drainHours.js): load, temp
//   sheetRuns — which test ran before the Cycle plan, from the lab's sheets — drain by age ONLY
export const PARTS = {
  readings: { url: '/data/lifetime.json', pick: j => j, label: 'battery-cycle counter', fresh: true },
  curves: { url: '/data/curves.json', pick: j => j.curves || null, label: 'battery curves' },
  drops: { url: '/data/drops.json', pick: j => j.devices || null, label: 'battery-age ledger' },
  hours: { url: '/data/hours.json', pick: j => j.devices || null, label: '15-minute history' },
  sheetRuns: { url: '/data/sheet-runs.json', pick: j => j.runs || null, label: 'lab sheet runs' },
  hostApp: { url: '/data/hostapp.json', pick: j => j.devices || null, label: 'app-on-screen history' },
};
const RETRIES = 3, sleep = ms => new Promise(r => setTimeout(r, ms));
const setPart = (name, p) => { state.parts = { ...state.parts, [name]: p }; bump(); };
// One file, retried RETRIES times (2 s, 6 s, 18 s apart). A failed reload keeps what was loaded
// before rather than blanking that part of the page; 404 = the sweep has not written it yet.
// The page shows each part's state where that data is used (src/components/PartStatus.jsx).
export async function loadPart(name, waitMs = 2000) {
  const { url, pick, fresh } = PARTS[name];
  for (let i = 0; i < RETRIES; i++) {
    setPart(name, { state: 'loading', tries: i + 1 });
    try {
      const r = await fetch(url, fresh ? { cache: 'no-store' } : undefined);
      if (r.status === 404) { state[name] = null; setPart(name, { state: 'missing' }); return; }
      if (!r.ok) throw new Error(`the server answered ${r.status}`);
      state[name] = pick(await r.json());
      setPart(name, { state: 'ok' });
      return;
    } catch (e) {
      if (i === RETRIES - 1) { setPart(name, { state: 'error', err: e.message === 'Failed to fetch' ? 'network error' : e.message }); return; }
      await sleep(waitMs * 3 ** i);
    }
  }
}
/** Retry one part from the page ("Couldn't load … · Retry"). */
export const retryPart = name => loadPart(name);
async function loadReadings() {
  await Promise.all(Object.keys(PARTS).map(loadPart));
}

export async function topUp(force = false) {
  if (await topUpFromServer(force)) return;
  let c = null; try { c = JSON.parse(localStorage.getItem(TOPKEY)); } catch (e) {}
  if (c) { TOP = c.devices; derive(); bump(); }
  if (c && !force && Date.now() - c.at < 6 * H) return;
  const now = Date.now(), base = state.meta ? Date.parse(state.meta.generatedAt) : now;
  const from = Math.min(base - 3 * DAY, now - 14 * DAY), out = {};
  await mapLimit(state.DEV, 3, async d => {
    const rows = normalize(await fetchHistoryRange(d.serial, from, now, 600)), res = detectCycles(rows, { nowMs: now, ...state.opts, offlineMin: 45 });
    const h = HIST[d.serial] || {}, lastC = h.cycles?.length ? h.cycles[h.cycles.length - 1].end : from, lastI = h.interrupted?.length ? h.interrupted[h.interrupted.length - 1].end : from;
    const thermal = {}; [...res.cycles, ...(h.cycles || []).filter(c => c.start >= from)].forEach(c => { const t = thermalStats(rows, c.start, c.end); if (t) thermal[c.start] = t; });
    out[d.serial] = { cycles: res.cycles.filter(x => x.start >= lastC), interrupted: res.interrupted.filter(x => x.start >= lastI), charges: chargeSegments(rows), thermal };
  });
  if (Object.keys(out).length < state.DEV.length) return; // a partial sweep would under-report; keep the old cache
  TOP = out; try { localStorage.setItem(TOPKEY, JSON.stringify({ at: now, devices: out })); } catch (e) {}
  derive(); bump();
}

export async function boot() {
  state.ready = false; state.error = null; bump();
  state.backend = await detectBackend();
  if (!hasConfig()) { state.error = 'No API key configured.'; bump(); return; }
  try {
    const [rows, hist] = await Promise.all([
      devicesWithRetry(),
      fetch('/data/cycles.json').then(r => r.ok ? r.json() : null).catch(() => null),
    ]);
    // The static import is most of the history (364 cycles against the sweep's ~20). It was
    // generated for the "Test Cycles" group, but a cycle is a fact about a DEVICE, not about
    // a group — so it is merged per serial, for whichever of its devices are in scope now,
    // rather than only when the file's group label matches. Devices in the current group
    // that the import never covered simply have no history before the sweep started.
    setDevices(rows);
    if (!hist) state.seed = { ok: false, why: 'data/cycles.json did not load' };
    else {
      state.meta = hist; HIST = hist.devices;
      const mine = state.DEV.filter(d => HIST[d.serial]);
      state.seed = {
        ok: mine.length > 0, group: hist.group, covered: mine.length, fleet: state.DEV.length,
        cycles: mine.reduce((n, d) => n + (HIST[d.serial].cycles?.length || 0), 0),
        missing: state.DEV.filter(d => !HIST[d.serial]).map(d => d.serial),
        why: mine.length ? null : `data/cycles.json covers none of the ${state.DEV.length} devices in "${GROUP}"`,
      };
    }
    try { TOP = JSON.parse(localStorage.getItem(TOPKEY))?.devices || {}; } catch (e) {}
    derive(); state.ready = true; bump();
    pollHostApp(true);
    topUp().catch(e => console.warn('history top-up failed:', e));
  } catch (e) {
    state.error = e.message === 'Failed to fetch' ? 'Network error — the MDM is unreachable from this machine.' : `The MDM answered ${e.message}.`;
    state.error += ' Trying again every 30 s.';
    bump();
    setTimeout(() => { if (!state.ready) boot() }, 30e3); // 18 Nov 2026: one MDM timeout left the page blank until a reload
  }
}

// The first device list, tried 3 times (the MDM can take 30 s and time out once, 18 Nov 2026)
async function devicesWithRetry() {
  for (let i = 0; ; i++) {
    try { return await fetchDevices({ fresh: true }) }
    catch (e) { if (i >= 2) throw e; await new Promise(r => setTimeout(r, i ? 10e3 : 3e3)) }
  }
}

// Whether each tablet's host app (the ads) is on screen now, at most once a minute (Today, the bell).
// Devices on a client older than 1.11.0 are not in the list.
// The MDM's list, kept as it came; hostAppNow = that list corrected by each device's fresh check-in (mergeHostApp in
// hostApp.js), rebuilt on every list and every 30 s device snapshot — the list alone lagged (2 Nov 2026).
let hostAppList = null;
const refreshHostAppNow = () => { if (hostAppList) state.hostAppNow = mergeHostApp(hostAppList, state.DEV.map(d => d.snap)); };
export async function pollHostApp(force = false) {
  if (!force && Date.now() - state.hostAppAt < 60e3) return;
  state.hostAppAt = Date.now();
  try { const r = await fetchHostApp('6h'); hostAppList = r.devices || []; refreshHostAppNow(); bump(); }
  catch (e) { /* keep the last answer; asked again next minute */ }
}

export async function poll() {
  if (!state.ready || document.hidden) return;
  pollHostApp();
  try { setDevices(await fetchDevices({ fresh: true })); derive(); refreshHostAppNow(); state.error = null; bump(); } catch (e) { /* keep the last snapshot on screen */ }
}
// Every 5 min, ask the backend when it last swept the MDM. When a newer sweep has run, pull
// its finished runs (and the recorded counter / curves) in, so an open page picks up new
// cycles without a reload and the "runs checked … ago" label stays true.
let lastStatusAt = 0;
export async function pollSweep(force = false) {
  if (!state.ready || !state.backend || (!force && document.hidden)) return;
  if (!force && Date.now() - lastStatusAt < 5 * 60e3) return;
  lastStatusAt = Date.now();
  try {
    const r = await fetch('/api/status', { cache: 'no-store' }); if (!r.ok) return;
    const st = await r.json(), before = state.server?.lastSweepAt || 0;
    state.server = st;
    if ((st.lastSweepAt || 0) > before) await topUpFromServer(false); else bump();
  } catch (e) { /* keep what is on screen */ }
}
export function startPolling() {
  const t = setInterval(() => { poll(); pollSweep(); }, 30e3);
  const vis = () => { if (!document.hidden) { poll(); pollSweep(); } };
  document.addEventListener('visibilitychange', vis);
  return () => { clearInterval(t); document.removeEventListener('visibilitychange', vis); };
}
