// Shared API wiring — config storage, fetchDevices/fetchHistory, the sessionStorage cache.
//
// Two ways to reach the MDM, picked once at boot by detectBackend():
//   · served by server/ (the normal deployment): every call goes to the backend's /api/devices
//     and /api/history proxies — no key in the browser, one upstream request per TTL shared by
//     every open tab on every machine, rate-limited per client.
//   · opened as plain files / another static host: direct calls to the MDM with the QA key
//     from Settings, as before.
import { keepDevice, normDevices, noteVenue, setLabChanges } from './device.js';
export function apiBase() { return (localStorage.getItem('apiBase') || '').replace(/\/$/, ''); }
export function apiKey() { return localStorage.getItem('apiKey') || ''; }
export function hasConfig() { return BACKEND || !!(apiBase() && apiKey()); }
export let BACKEND = false, BACKEND_STATUS = null;
export async function detectBackend() {
  try {
    const r = await fetch('/api/status', { cache: 'no-store' }); if (!r.ok) return false;
    BACKEND_STATUS = await r.json(); BACKEND = !!BACKEND_STATUS.configured; return BACKEND;
  } catch (e) { return false; }
}
// With the backend, one slow or failing call must not hammer it: a 429 is honoured for Retry-After.
let pausedUntil = 0;
async function call(url, headers) {
  if (Date.now() < pausedUntil) throw new Error(`rate limited — retry in ${Math.ceil((pausedUntil - Date.now()) / 1000)}s`);
  const res = await fetch(url, { headers });
  if (res.status === 429) { pausedUntil = Date.now() + (+res.headers.get('retry-after') || 10) * 1000; }
  if (!res.ok) { let m = `${res.status} ${res.statusText}`; try { m = (await res.json()).error || m; } catch (e) {} throw new Error(m); }
  return res.json();
}

// Scope (group) is a setting, not a per-page filter — the testing team works within
// one lab group, so it's set once (via the scope badge's dropdown) and every page
// respects it automatically rather than each page pulling the whole fleet and
// filtering client-side. Restaurant scoping was tried and dropped — group only, for now.
// MDM groups that were renamed: a browser that saved the old name moves to the new one (30 Oct 2026: the MDM's
// "Test Lab units" became "HW Testing" and the old name answered 404, so the dashboard showed nothing)
export const GROUP_RENAMED = { 'Test Lab units': 'HW Testing' };
export function scopeGroup() {
  let g = ''; try { g = localStorage.getItem('scopeGroup') || ''; } catch (e) { return ''; }
  if (GROUP_RENAMED[g]) { g = GROUP_RENAMED[g]; try { localStorage.setItem('scopeGroup', g); } catch (e) {} }
  return g;
}

function clearDeviceCache() {
  try {
    Object.keys(sessionStorage).filter(k => k.startsWith('cache:devices')).forEach(k => sessionStorage.removeItem(k));
  } catch (e) {}
}

export function setScopeGroup(group) {
  localStorage.setItem('scopeGroup', group.trim());
  clearDeviceCache(); // scope changed — any cached list under the old scope is now wrong
}

export function saveConfig(base, key) {
  localStorage.setItem('apiBase', base.trim());
  localStorage.setItem('apiKey', key.trim());
  clearDeviceCache();
}

export async function fetchFilters() {
  return call(`${apiBase()}/api/v1/devices/filters`, { 'X-API-Key': apiKey() });
}
function historyCall(serial, start, end, intervalSec, cycles = false) {
  const q = `start=${start.toISOString()}&end=${end.toISOString()}&interval_sec=${intervalSec}${cycles ? '&cycles=true' : ''}`;
  return BACKEND ? call(`/api/history/${encodeURIComponent(serial)}?${q}`) : call(`${apiBase()}/api/v1/devices/${encodeURIComponent(serial)}/history?${q}`, { 'X-API-Key': apiKey() });
}

// ── Persistent cache (sessionStorage) ──────────────────────────────────────────
// Keyed per-tab, survives navigating between pages (the whole point of pulling this
// out of in-memory JS objects) but clears when the tab closes — never serves a week-
// old number silently. Each entry carries its own TTL; fetchDevices/fetchHistory
// return the cached value instantly when fresh, and a hard refresh (refreshBtn) can
// force a bypass via { fresh: true }.
const DEVICES_TTL_MS = 20_000;   // once-a-cycle snapshot; 20s avoids a refetch per page nav
const HISTORY_TTL_MS = 60_000;   // history for a given range barely changes minute to minute

function cacheGet(key, ttlMs) {
  try {
    const raw = sessionStorage.getItem(key);
    if (!raw) return null;
    const { t, v } = JSON.parse(raw);
    if (Date.now() - t > ttlMs) return null;
    return v;
  } catch (e) { return null; }
}
function cacheSet(key, value) {
  try { sessionStorage.setItem(key, JSON.stringify({ t: Date.now(), v: value })); } catch (e) { /* storage full/private mode — just skip caching */ }
}

/** The lab list's changes made on the Summary screen (server/labDevices.mjs); no body = read, else { add | remove, by, note }. */
export async function labDevices(body) {
  const r = await fetch('/api/lab-devices', body ? { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) } : { cache: 'no-store' });
  let j = null; try { j = await r.json(); } catch (e) {}
  if (r.ok && j?.changes) setLabChanges(j.changes);
  return { ok: r.ok, http: r.status, ...(j || {}) };
}

/** The FW versions screen's edits (server/fwVersions.mjs); no body = read, else { device, versions, by }. */
export async function fwVersionEdits(body) {
  const r = await fetch('/api/fw-versions', body ? { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) } : { cache: 'no-store' });
  let j = null; try { j = await r.json(); } catch (e) {}
  return { ok: r.ok, http: r.status, ...(j || {}) };
}

export async function fetchDevices(opts = {}) {
  const group = scopeGroup();
  const key = `cache:devices:${group}`;
  if (!opts.fresh) {
    const cached = cacheGet(key, DEVICES_TTL_MS);
    if (cached) return cached;
  }
  const qs = ''; // every device; the lab's are picked by keepDevice (LAB_SERIALS), not by an MDM group
  if (BACKEND) await labDevices().catch(() => {}); // the Summary screen's changes, before the list is filtered
  const data = BACKEND ? await call(`/api/devices${qs}`) : await call(`${apiBase()}/api/v1/devices${qs}`, { 'X-API-Key': apiKey() });
  const all = Array.isArray(data) ? normDevices(data) : data; noteVenue(all);
  const kept = Array.isArray(all) ? all.filter(keepDevice) : all; // EXCLUDED_SERIALS (device.js)
  cacheSet(key, kept);
  return kept;
}

/** Open or close Nugget (the device's role app) on a lab tablet, through our server only (it holds the key and
 *  allows lab devices only). Resolves to the MDM's answer: { status, done, output } or { error }. */
export async function appCommand(serial, action, by = '') {
  const r = await fetch(`/api/app/${encodeURIComponent(serial)}/${action}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ by }) });
  let j = null; try { j = await r.json(); } catch (e) {}
  return { ok: r.ok, http: r.status, ...(j || {}) };
}

/** Open / Close on all, run by our server (runAppBulk in server.mjs): no body → the current / last run; { action, serials, by }
 *  starts one (409 while one runs). */
export async function appBulk(body) {
  const r = await fetch('/api/app-bulk', body ? { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) } : { cache: 'no-store' });
  let j = null; try { j = await r.json(); } catch (e) {}
  return { ok: r.ok, http: r.status, ...(j || {}) };
}

/** Open / close on a schedule, run by our server (server/appSchedule.mjs): no body → { jobs }; { action, at, daily,
 *  serials, by } adds one; { remove: id } drops one. */
export async function appScheduleJobs(body) {
  const r = await fetch('/api/app-schedule', body ? { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) } : { cache: 'no-store' });
  let j = null; try { j = await r.json(); } catch (e) {}
  return { ok: r.ok, http: r.status, ...(j || {}) };
}

/** WLC by battery level, run by our server (server/wlcBattery.mjs): no body → { rules }; { pct, enabled, serials, by }
 *  adds one; { remove: id } drops one. */
// notes kept on a device for good (server/deviceNotes.mjs): no body = read this device's; else add / edit / remove
export async function deviceNotes(serial, body) {
  const r = await fetch(body ? '/api/device-notes' : `/api/device-notes?serial=${encodeURIComponent(serial)}`,
    body ? { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ serial, ...body }) } : { cache: 'no-store' });
  let j = null; try { j = await r.json(); } catch (e) {}
  return { ok: r.ok, http: r.status, ...(j || {}) };
}

export async function wlcBatteryRules(body) {
  const r = await fetch('/api/wlc-battery', body ? { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) } : { cache: 'no-store' });
  let j = null; try { j = await r.json(); } catch (e) {}
  return { ok: r.ok, http: r.status, ...(j || {}) };
}

/** Wireless charging on a lab T7's pad on / off, through our server (lab devices only). Resolves to the MDM's
 *  answer { serial, enabled, connected } or { error }. */
export async function wlcCommand(serial, enabled, by = '') {
  const r = await fetch(`/api/wlc/${encodeURIComponent(serial)}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ enabled, by }) });
  let j = null; try { j = await r.json(); } catch (e) {}
  return { ok: r.ok, http: r.status, ...(j || {}) };
}

/** WLC toggling on a timer, run by our server: the job now, start it ({ serials, everyMin, first, by }), stop it. */
export async function wlcToggleJob(body) {
  const r = await fetch('/api/wlc-toggle', body ? { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) } : { cache: 'no-store' });
  let j = null; try { j = await r.json(); } catch (e) {}
  return { ok: r.ok, http: r.status, ...(j || {}) };
}

/** Every device's host app (the ads) on screen now: GET /testdata/host-app (src/lib/hostApp.js). */
export async function fetchHostApp(range = '6h') {
  const qs = `?range=${range}`; // every device (the lab's are read by serial)
  return BACKEND ? call(`/api/host-app${qs}`) : call(`${apiBase()}/api/v1/devices/role-app${qs}`, { 'X-API-Key': apiKey() });
}

export async function fetchHistory(serial, hours, opts = {}) {
  const key = `cache:history:${serial}:${hours}`;
  if (!opts.fresh) {
    const cached = cacheGet(key, HISTORY_TTL_MS);
    if (cached) return cached;
  }
  const end = new Date();
  const start = new Date(end.getTime() - hours * 3600 * 1000);
  const rows = await historyCall(serial, start, end, hours <= 24 ? 300 : 1800, true);
  cacheSet(key, rows);
  return rows;
}

// Run `fn` over `items` with at most `limit` in flight at once — used for the
// per-device sparkline fetches, which used to run one at a time (N sequential round
// trips) and were the actual cause of "loading takes forever" on a bigger fleet.
export async function mapLimit(items, limit, fn) {
  const results = new Array(items.length);
  let next = 0;
  async function worker() {
    while (next < items.length) {
      const i = next++;
      try { results[i] = await fn(items[i], i); } catch (e) { results[i] = undefined; }
    }
  }
  await Promise.all(new Array(Math.min(limit, items.length)).fill(0).map(worker));
  return results;
}

// Config now lives on its own settings.html page, not inline on each dashboard page.
// Call this on load: if config is missing, shows a banner pointing at Settings instead
// of running onReady. Every page's topbar should still link to settings.html so there's
// always a way in.
export function requireConfig(bannerEl, onReady) {
  if (hasConfig()) { onReady(); return; }
  if (bannerEl) {
    bannerEl.hidden = false;
    bannerEl.innerHTML = 'No API key configured yet — <a href="settings.html" style="color:inherit;font-weight:700;text-decoration:underline">open Settings</a> to add one.';
    bannerEl.classList.remove('in'); void bannerEl.offsetWidth; bannerEl.classList.add('in');
  }
}

// Visible, everywhere — scoping was applying silently (set in Settings, invisible on
// every other page), which reads as "it's not scoped at all." The badge is the scope
// picker itself (a dropdown of groups, filled from /testdata/filters) rather than a
// link elsewhere — picking a group clears the stale cache and reloads the page.
//
// The popover is appended to <body>, not rendered inline under the badge. Several
// pages have an ancestor (e.g. .topbar, animated on load) whose CSS animation creates
// an implicit stacking context — any z-index on a descendant is then trapped inside
// that context and can never out-paint that ancestor's later DOM siblings (the stats
// row, the table) no matter how high the z-index number is. Rendering at the body
// level and positioning it with fixed coordinates sidesteps that entirely.
let scopePop = null;
function getScopePop() {
  if (scopePop) return scopePop;
  scopePop = document.createElement('div');
  scopePop.className = 'scope-pop';
  scopePop.hidden = true;
  document.body.appendChild(scopePop);
  document.addEventListener('click', () => { scopePop.hidden = true; });
  window.addEventListener('scroll', () => { scopePop.hidden = true; }, true);
  return scopePop;
}

export function initScopeBadge(el) {
  if (!el) return;
  const group = scopeGroup();
  el.innerHTML = `<button type="button" class="scope-badge" id="scope-badge-btn">${group || 'All devices'}</button>`;
  const btn = el.querySelector('#scope-badge-btn');
  const pop = getScopePop();

  btn.addEventListener('click', async e => {
    e.stopPropagation();
    const wasOpen = !pop.hidden;
    pop.hidden = true;
    if (wasOpen) return;

    const rect = btn.getBoundingClientRect();
    pop.style.position = 'fixed';
    pop.style.top = `${rect.bottom + 6}px`;
    pop.style.left = `${rect.left}px`;
    pop.hidden = false;
    pop.innerHTML = '<div class="scope-pop-loading"><span class="spinner" style="border-color:var(--border);border-top-color:var(--accent)"></span></div>';
    try {
      const { groups } = await fetchFilters();
      const options = ['', ...groups];
      pop.innerHTML = options.map(g => {
        const active = g === group;
        return `<button type="button" class="scope-opt${active ? ' active' : ''}" data-group="${g}">${g || 'All devices'}</button>`;
      }).join('');
      pop.querySelectorAll('.scope-opt').forEach(opt => opt.addEventListener('click', () => {
        setScopeGroup(opt.dataset.group);
        location.reload();
      }));
    } catch (err) {
      pop.innerHTML = `<div class="scope-pop-loading">Error: ${err.message}</div>`;
    }
  });
}

export function showBanner(el, msg) {
  if (!el) return;
  if (!msg) { el.hidden = true; return; }
  el.hidden = false;
  el.textContent = msg;
  el.classList.remove('in'); void el.offsetWidth; el.classList.add('in');
}

// Arbitrary-range history for the cycle backsweep. Fetched in 7-day chunks (the API's
// default window) so a long lookback never depends on an unverified server-side limit.
export async function fetchHistoryRange(serial, startMs, endMs, intervalSec = 600) {
  const CHUNK = 7 * 86400 * 1000;
  const out = [];
  for (let s = startMs; s < endMs; s += CHUNK) {
    const e = Math.min(s + CHUNK, endMs);
    out.push(...await historyCall(serial, new Date(s), new Date(e), intervalSec));
  }
  return out;
}
