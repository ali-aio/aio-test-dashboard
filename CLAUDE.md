# AIO Test Dashboard

A standalone static dashboard for AIO's testing/QA team — battery-cycle tracking,
fleet overview, device history. **It is a separate project from the MDM.**

## Hard rule: never touch the MDM

This repo lives on its own, outside the `aio-mdm` tree, on purpose. It talks to the
MDM only through the fixed read-only HTTP API documented below.

- **Never edit, clone, or open `aio-mdm-web` or any other MDM repo from here.** If a
  feature needs a new field, a new endpoint, or a backend change, that is out of
  scope for this repo — tell the person asking, don't go implement it in the MDM
  yourself.
- **Never commit to or push a different repo.** This CLAUDE.md governs this
  directory only.
- If the existing API genuinely can't do what's being asked (a field isn't exposed,
  a filter doesn't exist), say so explicitly and stop — don't route around it by
  calling undocumented MDM endpoints or guessing at internal behavior.

## Who works here

The person extending this repo day-to-day is **not** the person who built the MDM
backend it talks to. Treat every request as: read what they're asking for, make the
UI/data change inside this repo using the API contract below, then redeploy (see
Deploying). Don't assume access to or knowledge of the MDM's internals beyond what's
written here.

## API contract (the only thing this repo may call)

Base URL — pick one, set in Settings (`settings.html`), stored in `localStorage`:

| Environment | Base URL |
|---|---|
| Live (real fleet) | `https://mdm.dev.aioapp.com` |
| Stage | `https://mdm-stage.dev.aioapp.com` |

Auth: header `X-API-Key: <key>` on every request. The key is a **QA-scoped,
read-only** key (`QA_API_KEY` on the server side) — it cannot reboot, wipe, or
otherwise command a device, only read telemetry. Get a key from whoever administers
the MDM; this repo has no way to mint one.

**The team's QA key (use it, don't ask for it again)** lives in `server/config.json` (`apiKey`, gitignored) on the lab laptop —
not written here, as this repo is public. **17 Dec 2026: the key changed** (the user gave a new `mdk_dev_…` key; the old one
answers 401) and is set there; the browser needs it in Settings only when served without our backend.

**17 Dec 2026: the API moved off `/api/v1/testdata`** (the MDM team; the old paths answer **410 Gone**, though they said they'd
work until 31 Jan 2027): `testdata/devices` → `/api/v1/devices` (each row is the full device, its check-in in **`latest_extra`**
instead of `extra`, `product` with `device_class` often empty — `normDevices` in `src/lib/device.js` maps rows back to the old
shape wherever the list comes in), `testdata/filters` → `/api/v1/devices/filters`, `…/{serial}/history` → `/api/v1/devices/{serial}/history`
(rows still have `extra`), `testdata/host-app` → `/api/v1/devices/role-app`, `…/{serial}/host-app` → `/api/v1/devices/{serial}/role-app`,
`…/{serial}/app/open|close`, `/screen`, `/wlc` → `/api/v1/devices/{serial}/…`, `testdata/commands/{id}` → `/api/v1/commands/{id}`
(plus `command`, `deliveries`). The sections below still name the old `testdata` paths; read them with this mapping.

Every endpoint is scoped to **firmware-client devices only** (T7/Kiosk — the
`agent_kind=firmware` fleet), not DPC-agent devices, and CORS is wide open (`*`).

### `GET /api/v1/testdata/devices`

Fleet snapshot, one row per device. Optional `?group=<name>` narrows to one group
(get the list of valid names from `/testdata/filters` below) — there is no
restaurant filter, group only.

```json
[
  {
    "serial_number": "AT070AABU00231",
    "device_class": "t7",
    "restaurant_name": "",
    "groups": ["Test Cycles"],
    "last_seen_at": "2026-10-06T12:10:34Z",
    "battery_pct": 84,
    "battery_temp_c": 37.1,
    "charging": false,
    "wlc_state": "",
    "charging_pad": false,
    "ram_used_pct": 0,
    "storage_free_pct": 0,
    "discharge_total_pct": 3097,
    "discharge_backfilled": true,
    "extra": { "...": "the device's full latest check-in payload, raw" }
  }
]
```

`extra` is the device's entire last check-in JSON blob, passed through unmodified.
**New telemetry fields show up there automatically** as the MDM client starts
reporting them — that's the whole point of this field existing. Don't ask for a new
top-level field to be added for something that's already sitting in `extra`; read it
from there instead (see `shared/chart.js`'s `JSON.parse(r.extra)` pattern).

`discharge_total_pct` is the lifetime cumulative battery discharge; divide by 100
for "equivalent full cycles" — see `index.html`.

### `GET /api/v1/testdata/devices/{serial}/history`

Time-series for one device. Query params: `start`, `end` (RFC3339, default last 7
days), `interval_sec` (default 300), `cycles` (`true`/`false`, default false).

```json
[
  {
    "serial_number": "AT070AABU00231",
    "battery_pct": 84,
    "build_id": "...",
    "extra": { "...": "..." },
    "timestamp": "2026-10-06T12:10:00Z",
    "sample_at": "2026-10-06T12:10:00Z",
    "last_seen_at": "2026-10-06T12:10:34Z",
    "empty": false
  }
]
```

**`empty: true` rows are placeholders for a no-data gap (device offline, nothing
sampled) — `battery_pct` on those rows is a meaningless 0, not a real reading.**
Always filter `rows.filter(r => !r.empty)` before plotting anything, exactly like
`shared/chart.js` does. Forgetting this is the one bug that's bitten this repo
before (a chart "spiking to zero" on every gap) — don't reintroduce it.

### `GET /api/v1/testdata/filters`

```json
{ "groups": ["Test Cycles", "Test Lab units", "..."], "restaurants": ["..."] }
```

Used only to populate the cycles-group picker in Settings (`#/settings`, via
`fetchFilters` in `shared/data.js`). The old topbar scope badge (`initScopeBadge`) is
legacy — only `index.prev.html` still calls it. Restaurant names come back too but this
repo doesn't use them — group-only scoping was a deliberate choice, not an
oversight; don't add restaurant filtering back in without being asked.

### Host app on screen (added by the MDM team 21 Oct 2026, read-only, same key)

Whether each tablet's **host app** (Nugget, which plays the ads) was on screen. Data from firmware client
**1.11.0+**, kept from **17 Oct 2026** (our lab devices report from ~23 Oct; 4 of 21 on older clients don't).
The guide is the MDM repo's `docs/TESTDATA_HOST_APP_GUIDE.md` (the user pasted it; don't open the MDM repo).

- `GET /api/v1/testdata/host-app?group=&range=6h|24h|7d` — one row per reporting device: `state`
  (`on_screen` / `off_screen` / `unknown`), `why` (`app_in_foreground`, `screen_off`, `app_not_in_foreground`,
  `no_report`, `device_offline`), `since`, `on_screen_s` / `off_screen_s` / `unknown_s`, `on_screen_pct`.
- `GET /api/v1/testdata/devices/{serial}/host-app?range=6h|24h|7d|30d` — `now`, `totals`, and `spans`
  (`from`, `to`, `state`, `why`, `seconds`) covering the window with no gaps, oldest first; `events` behind them.
- 400 bad range / window (over 31 d, 7 on the list), 401 key, 404 unknown serial / group.

### Testing team API, 2 Nov 2026 (the MDM team's guide, pasted by the user)

Same base (`https://mdm.dev.aioapp.com/api/v1/testdata`), same QA key, live only. **Lab devices only** (T7 / Kiosk on the
Firmware client at no venue); anything else answers 404. Every control call is in the MDM's activity log under `qa-api`.

- Reading: `GET /devices?group=`, `/filters`, `/devices/{serial}/history`, `/host-app`, `/devices/{serial}/host-app`, and new
  battery logs: `GET /battery`, `/devices/{serial}/battery?range=24h`, `…/battery/climbs` (charge climbs) — not used yet.
- Controlling (POST, JSON body; add `?wait=true` to wait up to 20 s for the result, else poll `GET /commands/{command_id}`):
  - `/devices/{serial}/app/open` `{"package"}` — **wakes the screen, clears the lock screen, opens the app**;
  - `/devices/{serial}/app/close` `{"package"}` — force-stops the app and checks it's gone (not said to clear Recents);
  - `/devices/{serial}/screen` `{"state":"on"|"off"}` — on wakes + clears the lock screen; off sleeps it;
  - `/devices/{serial}/wlc` `{"enabled":true|false}` — wireless charging on the pad (T7); answers at once
    `{serial, enabled, connected}`, a disconnected tablet takes it on reconnect — not used yet.
  - Package: the tablet's own app only — Nugget in any channel (`aio.app.nugget`, `.uatv2`, `.stagev2`, `.qa`, `.internal`).
- Result `{command_id, status: queued → sent → running → completed | failed | expired (not run in 5 min), done, output}`;
  output e.g. "opened …", "closed …", "screen on", "not installed: …", "stopped … but it started again (pid …)" (= failed).
- Errors: 400 bad package / body · 401 key · 403 not the tablet's own app (reply has `role_app`) · 404 unknown / not Lab ·
  409 tablet offline (not queued; reply has `last_seen_at`) or no charging pad (WLC).
- Coming (MDM team): group-based access, stage first.

## Structure

- `app.html` + `src/` — **the React app (v2)**, hash-routed: `src/main.jsx` ->
  `src/App.jsx` (shell, source list, status bar, inspector, v1/v2 picker, theme) ->
  `src/views/*.jsx`. Built with `npm run build` into `dist/` (Vite `base: '/dist/'`) and
  **served at `/`** (`server.mjs` answers `/` with `dist/app.html`; `/index.html`, `/dist/` and
  `/dist/app.html` redirect to `/`, keeping the `#/nx/…` part). It is the only dashboard: the v1 page is
  no longer reachable (the user, 21 Oct 2026: "we don't need the old view").
- **FW versions** tab (after Summary, `#/nx/fw`, `src/views/FwVersionsView.jsx`; the user, 17 Dec 2026): a plain table of every device
  type (T7, Kiosk 2.0, Kiosk 1.0, POS, KDS, KDS Flex — added 22 Dec 2026 at 4.4.13 —, MenuBoards — shown as "MenuBoards (Ihomemix)", `maker`, the user, 22 Dec 2026; `device` stays the key of saved edits —, MPOS) and the versions in use, typed in by the lab — a static list in
  `src/lib/fwVersions.js` (only the T7 reports to the testdata API). Edit that file, and `FW_UPDATED`, when a version changes.
  Look (the user, 17 Dec 2026: "take some help from Dribbble"): a header band (totals; its search box removed the same day), then one card
  per type with a drawn icon (`kind`) and an accent from the chart palette, each version numbered with a copy button; shown without waiting for the MDM.
  **Each card has Edit** (a pencil; the user, 18 Dec 2026: "add edit option so if user want to edit the versions"): the versions become text boxes
  (change, × remove, + Add a version; Enter / Save, Escape / Cancel). Saved on the lab laptop (`server/fwVersions.mjs`, `GET/POST /api/fw-versions`,
  `data/fw-versions.json`, gitignored: `{ edits: { [device]: { versions, at, by } } }`) and laid over the built-in list (`withFwEdits`), so every
  browser sees it; the card says "· edited 18 Dec 2026" and the header's Updated follows the newest edit. Device types themselves are still only
  in `src/lib/fwVersions.js`.
- **Device search + device page** — `src/components/DeviceSearch.jsx` sits in the header on every
  screen (`/` focuses it); a match opens `#/nx/device/<serial>` (`src/views/DeviceView.jsx`): status
  now, totals, battery curve per test, tests it has run (click → that test filtered to the device)
  and every run, all tests, newest first. Filters do not apply on that page.
  Its **Cycles** tile says only "battery cycles (MDM)", no "N test runs recorded since …" (the user, 1 Dec 2026: "hide this from all").
  **The search also finds lab devices the MDM no longer lists** but whose cycles we keep (the user, 1 Dec 2026: 00875, silent since
  12 Oct 2026, answered "No device matches"): `state.GONE` in `fleet.js` (lab serials in `data/cycles.json` / `topup.json` with no live
  row), in the search ("not in the MDM's list · past cycles only"), the device page and the history (`adaptAll`), never in `DEV`, so
  Today, the bell and the live tiles don't count them. 00875's 9 run-downs (8 May – 20 Sep 2026) are back under Old cycles.
- **Export CSV** — header button on every screen → `src/components/ExportDialog.jsx` (rendered on
  `<body>` via a portal; inside the sticky header a fixed overlay is trapped). Readings (the MDM
  history rows per device, at a chosen interval, `empty` rows dropped) or cycles (one row each);
  devices, time span and columns are picked by checkbox — **Serial and Time (local) are always in a readings file, Serial in a
  cycles file** (`always` in `csv.js`, the tick locked; the user, 29 Oct 2026: an export of Battery % + Wireless pad had no serial). Column definitions and CSV text live in
  `src/lib/csv.js` (tested). Readings fetches retry on the proxy's 429.
- **Old data** (a button in the Live pill's panel, `OldDataLink` in `src/components/HeaderTools.jsx`; not in the header row,
  which the user found too full, Oct 2026): opens the previous
  T7-Dashboard (the lab's imported CSVs, its own app) in a new tab on the same host, port `t7Port` from
  `/api/status` (8091, `T7_PORT`). `t7-dashboard/` is a copy of `~/Projects/T7-Dashboard/dist/` (no source
  maps), committed so the server box serves it; `server.mjs` serves it on that second port because its bundle asks for
  `/assets/…` at the root. To update it: build T7-Dashboard there, then
  `rsync -a --delete --exclude '*.map' ~/Projects/T7-Dashboard/dist/ t7-dashboard/`.
  On a browser's first visit it opens onto the lab's CSVs in `~/Projects/T7-Dashboard/history/` (its Vite build copies
  them to `history/` with an `index.json`; `loadBundledHistory` in its `src/lib/sample.js`) and keeps them in that
  browser's history; a localStorage flag (`t7-history-loaded`) stops removed files coming back. New CSVs go in that folder, then rebuild.
- **Header tools** (`src/components/HeaderTools.jsx`): the Live pill opens the last sweep time
  (no "cycles checked" text in the bar) and a Reload button (`location.reload()`), and the
  notification bell. The bell's rule is `src/lib/alerts.js` (tested): in the planned cycle running now
  (`cycleAt`), a device is raised when it is one of the few (1–2, or up to a fifth: `oddLimit`) that differ
  from the rest — on charge / on battery, wireless load (`wlc_status`), pad on/off (`wlc_charging`), not
  reporting, battery ≥ 15 points from the median, ≥ 8 °C hotter. Re-checked on every 30 s snapshot, so it
  works on every screen. The log, with read state, is per browser (localStorage `alertsLog`) and holds only the current cycle's: the next cycle (or, with none running, the next day) clears it.
  Clicking one opens Today.
- **What "cycles" counts** (`src/lib/splitCycles.js`): a cycle is one bench run of a test — devices that
  start the same test within `CYCLE_GAP_H` (3 h) are ONE cycle (`countCycles`/`cyclesText`), so 17
  devices on WLC on Load = "1 cycle · 17 devices". A single device's entries are its cycles. Counts
  of per-device entries say "device cycles" (`deviceCyclesText`). The MDM figure reads "battery cycles".
- **Counted cycles** (`src/lib/cycles.js`): besides run-downs and >= `minHours` timed runs, a discharge
  that went on charge (or went silent) at or below `endPct` (20%) counts too — fast tests like WLC on Load
  finish in 7–8 h. A running discharge is added to the Overview from the live window (`runningCycle`,
  `inProgress: true`); cycles with no stored curve are resampled from the live readings. A run started up
  to 2 h before a planned cycle's window still belongs to it (`EARLY_START_H`, `cycleAt`).
- **The lab's tests** (`TEST_TYPES` in `src/lib/plan.js`, each with an `about` line shown in the Cycle plan form;
  from the lab, Oct 2026). "Load" = something on the T7's wireless pad, which the T7 charges. Plans store the test's
  id, so renaming a test keeps old plans; a new test goes at the end (colour follows the position).
  Run most often: **Restaurant Case, WLC on Load, Ads only** (`frequent: true`, listed first in the Cycle plan form).

  | Test (code) | How it runs |
  |---|---|
  | Charging Cycle (CC) | The T7 charges; time to 50 / 80 / 95 / 100 %. |
  | WLC on Phone (WP) | A phone on the pad; the result is how long the phone takes to charge fully (depends on the phone — the MDM reports only the T7's battery, not the phone's). |
  | WLC on Load (WL) | A load on the pad with ads running, until the T7 powers off (10 % → 0 %). |
  | Ads only (DA, was "Discharging on Ads") | Only ads, no load, until the T7 powers off (0 %). |
  | WLC + Discharge on Ads (WD) | Ads running, a load on the pad for the first 3 h, until the T7 powers off (0 %). |
  | Burn-in Test (BI) | Production only: 4K video played continuously, no ads. |
  | Restaurant Case (RC) | A load on the pad for 3 h; the cycle runs 14 h. |
  | Discharge on Load only (LO) | Only a load on the pad, no ads, until the T7 powers off (0 %). |
  | Idle Cycle (IC) | On, off the charger, nothing running (no load, no test) until it powers off (~1 %/h). **Set by hand** for the devices it applies to (first: 00606, 00485 from 16 Oct 2026); never guessed by Auto, exempt from the 2 %/h floor, and not the bench's test on Today / alerts / Auto (`benchDecls`). |
  | Restaurant Scenario (RS, was Market Scenario until 17 Dec 2026; id `market`) | WLC switched on and off at set times, the same for every device in the cycle, to see how a device behaves in a restaurant. **Set by hand** (the pattern in the cycle note); never guessed or replaced by Auto, no set cycle or load time, so the pattern never counts as leaving the cycle. |
  | Reproducing Boot Loop (BL) | Charged to 3-4 %, then discharged, again and again. **Set by hand**; each device is one run over the entry's time (see Firmware tests). |
- **Auto Cycle plan** (`src/lib/autoPlan.js`, tested; `server/autoplan.mjs`, run at the end of every sweep): the lab no
  longer has to enter each day. The server reads each bench's test from the readings and writes it into the shared plan
  (`data/plan.json`) with `auto: { at, final, basis, was? }` and `by: 'Auto'`; the Cycle plan and Today show an **Auto**
  pill (reason on hover), everything else **By hand · name** (`src/components/PlanSource.jsx`). Rules (medians over the
  bench, ≥ 3 devices starting within 3 h): load on the pad ~3 h then ≈4 %/h → Restaurant Case if it goes back on charge
  (~14 h), WLC + Discharge on Ads if it runs to power-off; load the whole run → WLC on Load if ≤ `LOAD_ONLY_H` (10 h) to
  empty, else Discharge on Load only (ads aren't in the telemetry; the lab: WLC on Load 8–9 h, Load only 9–11 h); no load,
  ≥ 2 %/h → Ads only. Never guessed: Charging Cycle, WLC on Phone, Burn-in. "Load the whole run" = on the pad ≥ `WHOLE_RUN` (85 %) of it and still on at its end, and
  while running not before 5 h (16 Oct 2026 was called WLC on Load at 4.8 h, the pad off since 3.4 h). With a load on the
  pad the T7 can report `charging` for up to an hour while its battery falls; `runsFrom` ends a run on `charging` only
  when the battery rises (now or within 30 min), or that day's runs split in two. A running bench is added once it can be told
  (`final: false`, kept up to date). A person's entry for a different detectable test is **replaced once the run ends**
  (the lab's choice, Oct 2026), keeping `auto.was`; never on an entry with **`keepTest: true`** (the lab ran the test its own way: 13 Nov 2026, WLC on Load with WLC off at 15 %, which reads as WLC + Discharge); a several-day entry gets a one-day override instead. An entry a person
  edits (the form drops `auto`) or deletes is never touched again (`data/autoplan.json`: `made`, `applied`, plus every
  device's runs since 25 Sep so a sweep re-reads only 2 days at 5-min spacing). Every save stamps `mod`; a 409 merge in
  `planSync.js` keeps the newer copy of each entry, so a browser can't undo the server's update.
- **Ads on screen** (`src/lib/hostApp.js`, tested): the sweep keeps every device's host-app timeline in
  `data/hostapp.json` (`buildHostApp`: 30 days the first time, then the last 7, merged; kept 120 days); the server proxies
  the live list as `/api/host-app` (30 s cache), which the browser polls once a minute (`pollHostApp` in `fleet.js`).
  Every discharge run gets `screen` (`screenTime`: on screen / screen off / another app / not known, on-screen % of the
  known time, longest stretch off) and, for a test that runs ads (`ads: true` in `TEST_TYPES`: Restaurant Case, WLC on
  Load, Ads only, WLC + Discharge), `adsGap` when the app was off ≥ `ADS_GAP_MIN` (15 min) at a stretch or on screen under
  `ADS_MIN_PCT` (90 %). Shown as the **Ads on screen** tile (average %, drop-down of runs where ads stopped) and an
  **Ads on screen** column in Every cycle (red "· off 2h 10m"), three CSV columns; on **Today** an **Ads on screen n / N**
  tile (each device's state and since); and on the **bell**: in a running ads test, a device on battery whose app has been
  off screen ≥ 5 min ("ads stopped: screen off since 10:42"). "On screen" = Nugget in front with the screen on; whether an
  ad was actually playing is not reported.
  **The state now prefers each device's own check-in** (`mergeHostApp` / `fromCheckin` in `hostApp.js`, tested; rebuilt in
  `fleet.js` on every 30 s snapshot and every host-app list): when its check-in is ≤ 5 min old, `extra.screen_on` and the
  role app's `foreground` in `extra.host_app` decide; else the MDM's list row stands. 2 Nov 2026: the list said "Offline"
  for 00172 / 00485 while both checked in with Nugget in front (the user: "I don't want this issue again").
- **HW build** comes from the serial (`buildFromSerial`, `src/lib/device.js`): "BU" in it = Production
  Build, otherwise "OTG / Validation Build" (the serial can't tell those two apart).
- **Drain rate by battery age** (Summary screen, `src/components/DrainByAge.jsx` + `src/lib/drainHours.js` + `src/lib/drainAge.js`,
  tested): each device's drain (shown as % per 15 min) per **5 battery cycles** of age (0–5, 5–10, …), its last 7 days and its MDM count now,
  with pickers for **load** (pad), **ads** and **battery temperature** (and test), plus a fleet **Average by condition** table
  (each condition on its own). Worked out **per 15 minutes**, because one cycle mixes conditions (Restaurant Case: 3 h with a
  load, then none; a phone may sit on the pad for 20 min): the sweep keeps every device's 15-min slots off the charger
  (`data/hours.json` v 3, gitignored, `buildHours` in `server/sweep.mjs`: drop, minutes on battery, minutes with a load, mean
  battery temp; whole history once at 5-min readings, then extended). Only slots inside a counted cycle count (a device idle
  on a shelf does not), which also gives the slot its
  test; ads come from the test (`ADS_BY_TEST`, from the lab's descriptions; Old cycles / WLC on Phone = not known). The
  devices report the battery's temperature, not the room's — there is no external temperature in the API. Battery age at
  an hour comes from the drop ledger (`data/drops.json`, `buildDrops`): every point drained since its first reading, so
  cycles at time t = today's counter − what drained since t. Checked against the MDM: the counter's rise over 6 days matched
  the summed drops within ~2%; the counter is higher than the history's total only by what drained before the history starts.
  **Before the Cycle plan (25 Sep 2026) the test comes from the lab's own sheets** (`data/sheet-runs.json`, made by
  `scripts/sheet-runs.mjs` from the lab's CSVs + the server's `data/hours.json`; committed). The lab calls those sheets
  inconsistent, so **this table is the only thing allowed to read them** (not the plan, Auto or Health), and a sheet run
  is kept only where the readings agree: date (day/month and month/day both tried), drain within 25 %, load on the pad
  fits the test. A plan test wins over the sheet's; a sheet run counts even where the detector counted no cycle.
  Firmware v2.0.3–v2.0.4 (July – mid Aug 2026) reported `wlc_status` 0 with a load on the pad: in a sheet run the load
  then comes from the test (Restaurant Case / WLC + Discharge: first 3 h), elsewhere a slot draining ≥ 9 %/h with no
  load reported is "load not known".
  The same slots give each test's **Every cycle** table (`TestDetailView`) two columns, **Drain with WLC / without WLC**
  (`padSplit`: %/h over the cycle's slots with a load on the pad for most of the slot / without; under 30 min = —),
  for tests that place a load (Restaurant Case, WLC on Load, WLC + Discharge, WLC on Phone, Load only) and Old cycles.
  That table's **Export CSV** opens a menu (titles only, no descriptions — the user, 3 Nov 2026: "Per hour" confused lay readers):
  **This table, as shown (N rows)** (one row per cycle, search applied) or **All devices, hour by hour**
  (`cycleHoursCsv` in `csv.js`, tested: one row per device × cycle × hour — the hour's own Date and Time (no cycle-start / From / To /
  Hour / Minutes columns, the user, 26 Oct), Battery % at that time (one column) from the cycle's curve, drained or gained (no separate %/h: a row is an hour — the user, 26 Oct), minutes with a load on the pad from the slots, average / peak battery temp).
- **Battery health** (the **last card of the Summary screen**; until 21 Oct 2026 its own Health screen, whose address
  `#/nx/health` now opens Summary; `src/components/BatteryHealth.jsx` + `src/lib/health.js`, tested): one row per
  device for ONE discharge test picked at the top (the busiest by default). A run is comparable when it is a counted cycle of
  that test that started ≥ 95 %. Score = 0.6 × capacity + 0.1 × early drain + 0.3 × stress (early's weight goes to capacity
  when fewer than 3 runs have a curve). A load on the wireless pad drains ~3× faster (ads ~4 %/h, pad + ads ~13 %/h) and both
  happen under one test, so every run is judged against the baseline of its own **load class** (`loadClass`: pad on / off /
  unknown, from `padState`): capacity = each of the last 3 runs' `fullMs` as a share of its class baseline (median of the
  device's first 5 runs of that class, the fleet's first-5 median below 5), the median share capped at 100; early drain = the
  same for the points lost in the first hour (baseline ÷ now); a Load picker can narrow the page to one class. Stress = 100 −
  mean load over lifetime cycles, h ≥ 40 °C, h ≥ 45 °C, hours on charger at 100 %, discharges ended < 5 %, each as a share of
  the fleet p90. Penalties (30 days): the detector's `offline` interrupted discharge above 5 % (shutdown), a wired charge from
  ≤ 80 % that came off the cable below 100 % after > 1.5× the fleet's median time to 100 %, a > 5-point jump between readings
  ≤ 15 min apart off the charger. Good ≥ 90 and no penalty · Watch 80–89 or one penalty · Replace < 80, ≥ 2 penalties or ≥ 2
  shutdowns · "Not enough runs" < 3. All in the browser from data already loaded, only while the screen is open; nothing new
  on the server or the MDM. Single click selects a row (detail panel), the serial or a double-click opens the device page.
- **Today** shows the cycle running now; once it ends, it stays up for `RECENT_H` (6 h) as **Ended HH:MM** ("Ran for",
  "T7 battery, last cycle") until the next one starts — at 00:06 a cycle planned to 00:04 is not "No test set".
  With no planned cycle running and **most reporting devices on charge**, Today shows the **Charging Cycle** (every charge
  is one, no plan entry needed): "On charge", Charging for (median start of each device's current charge), Battery,
  Charge rate, Reaches 95 %, charts from the charge's start. This comes before a just-ended cycle.
  Its **Devices today** list says **On charger** (each device's charge start) and **Charge rate** (+ %/h gained), not Off charger / Drain (the user, 27 Oct 2026).
- `src/lib/window.js` — the 7-day reading window (every check-in: `interval_sec=60`, the MDM stores one per ~3 min) behind Today and the charts. It is
  kept in the browser's IndexedDB (`readings` store in `src/lib/db.js`), so a page open draws
  from the stored copy and fetches only the readings since (last stamp − 30 min). "Reload
  readings" bypasses it and refetches the full window.
- `src/components/SortTable.jsx` — every table sorts by any heading: first click highest
  first, second lowest first, third the table's own order, read from the displayed text
  ("9.1 h", "47.6 °C", "13h 45m", dates). Chart tables (`TableView`) use it by default; a
  hand-written table should be a `<SortTable head={[...]}>` rather than a bare `<table>`.
- `src/lib/plan.js` — the **declared test-type schedule**, the answer to the one thing MDM
  telemetry cannot supply. A declaration is (test type, date window, device group, time
  window); resolution order is explicit declaration > standing weekly rota > inferred from
  telemetry > unclassified. **Shared through our own backend** (owner's OK, Oct 2026): `data/plan.json`
  on the server box (the lab laptop, gitignored), `GET/PUT /api/plan?group=` in `server/plan.mjs`, synced by `src/lib/planSync.js`
  (pull every minute and on tab focus, push on every save, 409 + merge by id on a concurrent save,
  a browser's own plans merged in once on its first sync). localStorage is the per-browser cache;
  served without the backend it falls back to per-browser only.
  A declaration is one **cycle**: start date + time to end date + time (`spanDays` = days from
  start to end). Plans saved by the first From/To form have no `spanDays`; `loadDecls` reads them
  as one continuous cycle ending on their To date, which is how the lab used that form.
  `from`..`to` is only for repeating it (daily, or `repeat: 'weekly'`) — the form says so explicitly.
  A day can hold several cycles (`cyclesOn`); a run belongs to the cycle whose window it *started*
  in (`cycleAt`, which also checks cycles carried in from earlier days), and runs count on their
  start day. Devices are picked per cycle (all, or an explicit serial list); devices taken out
  mid-cycle are recorded on it (`removed`, with reason) and leave it from that moment.
  **Planned tests count only runs from 25 Sep 2026 on** (`PLAN_FROM` in `adapt.js`): anything earlier is Old cycles
  whatever a plan entry says, so no test's averages or per-hour charts mix in pre-plan runs. A run must also look like
  its test (`leftTest`): a test with a fixed cycle time (`hours` in `TEST_TYPES`, Restaurant Case 14 h) may run
  `CYCLE_SLACK_H` (2 h) longer, past that the device has left the cycle; one with a set load time (`loadHours`:
  Restaurant Case, WLC + Discharge — 3 h) is checked hour by hour (1 Oct 2026: 4 devices ran WLC on Load on a
  Restaurant Case bench): WLC active in each of the first `loadHours` hours and inactive from hour `loadHours + 2` on (hour 4 is when a 3 h
  load comes off), from the 15-min slots (`padHours`; an hour without readings is not judged). The lab: a device that
  behaves differently from the test is not in the cycle (one left off the charger on 16 Oct showed as
  69 h; a device starting up to 3 h after the others is still in the cycle, held to its own run time), and a
  discharge test drains ≥ 2 %/h (a device idling on the bench at ~1 %/h was not on it).
  **A device that leaves the cycle part-way keeps its data up to then** (`planFor` → `{ name, cutAt, why }`; the lab,
  Oct 2026: devices are mostly taken out after a few hours): taken out on Today (`removed`), past the cycle time, a
  load still on after the load hours, or none in one of them — `adaptCycle` cuts its curve, battery, duration and
  hours at that moment, marks it `leftCycle: { at, why }` ("· left cycle" in the tables, a CSV column), and its hours
  count for the test. **A device in a declared cycle never drops out of it** (the user, 2 Nov 2026: "if device removed from
  cycle, either out of track or by hand, still show that device data when that cycle is opened"): no load in hour 1, no pad
  readings in the load hours, under 2 %/h, taken out before its run started or in its first hour — it stays, left at that
  moment (0 h kept if at its start). A device taken out of an entry that lists only some serials is still that entry's
  (28 Oct: 15 out for WLC testing), and a run the detector filed as interrupted is kept when it was taken out by hand.
  Its whole run is kept beside the cut (`fullRun` on the cycle, never counted) and shown on each test screen in the
  **Left the cycle** card (`src/components/LeftCycle.jsx`: device, started, left at, kept, why, whole run, ▸ Full run → its
  curve, solid in the cycle, dashed after). Only runs matched by the rota alone (no plan entry) still go to Old cycles.
  A plan entry for some devices only (`group.kind: 'serials'`) is never another device's cycle (`plannedTest` filters by the run's serial; Auto ignores one covering under half a bench). A run only takes a declared cycle **of its own kind** (`testTypeFor` in `adapt.js`): a discharge never becomes a
  Charging Cycle, a charge never a discharge test. The charges themselves are the sweep's charge segments (`d.charges`,
  ≤ 30 % up to ≥ 90 %, with their own curve): **every charge from 25 Sep on is a Charging Cycle** with no plan entry
  (the lab recharges after every cycle, daily; their choice, Oct 2026), shown on the Overview and its Charging Cycle
  screen as battery gained, and in the Cycle plan's All cycles list only with **Show charging cycles** ticked.
  The Cycle plan screen has **All cycles** (`AllCycles` in `CyclePlanView.jsx`; a drop-down, closed by default — the user, 10 Nov 2026), above Firmware tests: one row per bench
  cycle of a planned test (`benchCycles`), newest first; a **Show charging cycles** tick box in its header (off by default, not remembered; ticking it opens
  the card; the same switch as the calendar's **⚡ Charging cycles** tick box beside its legend, which adds "⚡ 11:53 PM · 18" (start, devices; it was cut off with the word Charging) to the day each bench charge
  started and replaces that day's "no cycle") adds every bench charge as a grey "⚡ Charging Cycle" row between the tests (the user, 19 Nov 2026: "so the user won't confuse what each day
  was about"); a click opens that test with the cycle picked
  (`openCycle` in `App.jsx` -> `initialBench` on `TestDetailView`).
- `index.html` + (inline module script) — **the previous dashboard (v1), no longer served** (its address
  redirects to the React app; the file stays for reference and for `shared/`'s callers), one page, hash-routed:
  Overview (KPIs, weekly runtime trend, needs-attention, bench grid) · Devices (sortable
  table + inspector → device detail with runtime-per-cycle + cycle history) · Test cycles (UI label; code and routes still say "runs")
  (list → run detail) · Settings. Mac document-window shell; styles live in `app.css`
  (not `style.css`). Favicon is `assets/favicon.svg`.
- **Cycle definition** (see `shared/cycles.js`): a discharge starts ≥95% off the charger.
  It counts as a **run-down** when it drops below 5% and the device stops checking in for
  30 min, or as a **timed run** when it was recharged after at least 8 h (the lab's daily
  bench run: off the charger ~10:30, back on ~00:30 at 15–25%). Anything shorter, or lost
  above 5%, is "interrupted" and not counted. Thresholds (`fullPct`, `deadPct`, `minHours`,
  `offlineMin`) are editable in Settings (localStorage `cycleOpts`) and applied by
  `reclassify()` on the imported/swept lists, so no re-sweep is needed. Every counted cycle
  has `fullMs`, the projected runtime to empty (elapsed ÷ % drained × 100) — compare and
  chart that (`rt(c)`), never raw `durationMs`, or the 14 h timed runs and 26 h run-downs
  look like noise. One more threshold, `minDepth` (10 points), is a fixed default in
  `DEFAULTS` with no Settings input: a discharge must drop at least that far to count as
  timed or even be recorded as interrupted — shallower dips are charger wobble.
- `data/cycles.json` — static one-off import of every past cycle for the "Test Cycles"
  group (generated by a backsweep script outside the repo). Cycles since then come from
  `data/topup.json`, written by the backend sweep (below) — don't re-import just to pick
  up new cycles.
- `server/` — the backend: one dependency-free Node process that serves the static files
  (gzip, ETag/304) and sweeps the MDM every 30 min with the same `shared/cycles.js`
  detector, writing `data/topup.json` (gitignored, as is `server/config.json` holding the
  QA key). It also proxies the two read endpoints as `/api/devices` and
  `/api/history/:serial` with a 20 s / 60 s server-side cache and one shared in-flight
  fetch, so N browsers cost the MDM one request per TTL. Every upstream call goes through
  `server/mdm.mjs` (3 in flight, 120 ms apart); browsers are rate-limited per IP on
  `/api/*` (120/min, 429 + Retry-After). Still read-only against the MDM. `shared/data.js`
  picks proxy vs direct once at boot (`detectBackend()`); served without the backend, the
  pages call the MDM directly with the key from Settings and fall back to the old in-browser
  `topUp()`. Two more endpoints, both ours: `GET /api/status` (last sweep time, counts,
  last error, MDM client stats — what the app and `scripts/deploy-lab.sh` use to check the
  backend is up) and `POST /api/sweep` (sweep now; Settings → "Check for new cycles").
  See `server/README.md`.
- **UI shell** (`index.html` + `app.css`): the "Finder / Activity Monitor" option from
  `mac-demos.html` with the no-toolbar top from `toolbar-demos.html` (option A) — no app
  name anywhere. Source list on the left: search, Views (colored glyphs), fleet filters,
  smart lists, System/Settings (test cycles are one item under Views, no separate list); the table or charts pane; an inspector on the right
  (single click selects a row into it, double-click or Enter opens); status bar below with
  the sidebar / theme / inspector toggles. System font 13 px, hairlines, alternating rows,
  coral only for selection and the
  primary button. Keep new views on this grammar: a table in the pane, details in the
  inspector via `inspect(...)`, filters as source-list items.
- `shared/profile.js` — battery health (runtime-based proxy, Apple-style 80% line), charge
  segments (time to 50/80/95%, wired vs wireless pad via `wlc_status`) and per-cycle thermal
  stats (minutes ≥40/45 °C, temp per 10% charge bucket). Fed by the same 14-day history
  top-up as cycles; the pages are `#/health`, `#/charging`, `#/thermal`.
- `shared/runs.js` — test cycles ("runs" in code) started from the UI. **Stored in localStorage only**
  (the API is read-only), so runs are per-browser, not shared. Past runs shown as `R-…`
  are recovered from history by clustering cycle starts; UI-started runs are `L-…`.
- Settings (in-app, `#/settings`): API key + **cycles group** (the one group every page
  is scoped to; default "Test Cycles"). **Live MDM only — there is no stage mode in the
  UI.** The old standalone `settings.html` and the topbar scope dropdown are no longer
  used by `index.html`.
- `shared/data.js` — all API calls, the sessionStorage cache (20s devices / 60s
  history TTL), the scope badge, config helpers. Add new API interactions here, not
  duplicated inline in a page.
- `shared/chart.js` — the shared SVG line chart (crosshair + tooltip + charge bands)
  and the sparkline renderer. Both apply a moving-average smoothing + Catmull-Rom
  spline — keep that if you add another chart, it's there because raw battery
  readings are jittery enough to look broken otherwise.
- `assets/t7-icon.png` — the T7 device glyph, from the old shelf view in
  `cycles.html` (now removed, see git history). The real app doesn't use it; only
  `rack-demos.html` still references it.
- `index.prev.html` — the dashboard before the Finder shell (top bar + scope badge, uses
  `settings.html` and `style.css`). Kept for reference; the last consumer of
  `initScopeBadge`.
- `plan-mockups/` — **design only, not wired to anything**: seven pages with mock data
  (`00-approach` … `06-device`) for tagging every cycle with a test type (the lab's CSVs
  know it, MDM doesn't). Join key is device serial + calendar day. The proposal needs a
  small write endpoint on *our own* backend (`data/plan.json`) — "no write actions" below
  means no writes to the MDM or to devices; a write to this repo's own file is a separate
  decision that needs the owner's OK. Nothing in `index.html` reads a plan yet.
- `scripts/deploy-lab.sh` — release from another machine, see Deploying.
- Point-in-time design exploration, not linked from the real nav, safe to ignore or delete
  when stale: `mac-demos.html` (the three macOS-style directions, B chosen),
  `toolbar-demos.html`, `design-demos.html`, `app-demo.html`, `app-demo2.html`,
  `features-demo.html`, `demos.html`, `demos2.html`, `icon-demos.html`, `rack-demos.html`. Follow the same pattern (named options, mock data, a pros/cons note each)
  if you add a new one for a UI decision.

## Conventions

- **React 18 + Vite 5, JSX, no TypeScript.** The UI is React components in `.jsx`;
  everything that is not UI is plain `.js`/`.mjs`. Node runs the tooling only (`npm run
  dev`, `npm run build`) — it is not part of the frontend. This replaced the original
  vanilla-JS/no-build setup in Oct 2026, to match `/home/tariq/Projects/T7-Dashboard`.
- **Detection logic stays framework-free.** `src/lib/` is plain JS with no React import —
  cycles, profile, plan, fleet, window, format, device — so the browser and
  `server/sweep.mjs` run the same code, and it stays testable in Node. Only `src/views/`
  and `src/components/` may import React. `shared/*.js` are thin re-exports of `src/lib/`
  kept so the legacy page and the demo pages keep working; delete them once nothing
  imports `./shared/`.
- The backend (`server/`) is still plain Node with **zero npm dependencies** — the npm
  deps are build-time only (react, react-dom, vite, @vitejs/plugin-react).
- Theming matches the MDM dashboard's tokens (coral/periwinkle brand gradient,
  light/dark via `prefers-color-scheme`) — see the `:root` block in `app.css` (`style.css`
  is the old theme, still used by `settings.html` and the demo pages).
  Keep new UI inside those tokens rather than inventing new colors.
- Motion vocabulary (slidein/pop/pulse/spin/shake) is defined once in `style.css`
  and reused everywhere — reuse it rather than writing new keyframes per page.
- No restaurant scoping, no DPC-agent devices, no write actions of any kind — these
  are deliberate scope limits from how the API was designed for this team, not gaps
  to fill in without asking first.

## Deploying

There **is** a build step now, and it runs **on your machine, never on the server box** (the lab
laptop has no `node_modules`; fw2, the old host, had only Node v10 and Vite needs >= 18). So `dist/` is
**committed on purpose**: build locally, commit the result, and the server only ever serves static files.

```bash
npm test          # server-renders every view x every test type against real history
npm run build     # -> dist/ (commit it)
```

Run `npm test` before building. T7's views iterate cycle fields unconditionally, so a field
`src/lib/adapt.js` forgets is not a blank number but a crash the moment someone opens a
single test — that shipped once ("series is not iterable"). The test catches it in Node.

"Deploy" = get the latest files onto the host that serves them and make sure the server
process is serving the current code.

```bash
./deploy.sh
```

This restarts the Node backend (`server/server.mjs`) on port 8090 so it's serving
whatever is currently on disk. It needs `server/config.json` with the QA key for the
sweep to run (see `server/README.md`). Run it after pulling new changes. It runs the server as a
**systemd user service**, `aio-test-dashboard.service` (unit written to `~/.config/systemd/user/` on every
deploy, with the Node it picked), so it comes back by itself after a reboot or a crash — linger is on for
`test-team`, so no login is needed. Logs: `journalctl --user -u aio-test-dashboard`. Before Oct 2026 it was a
`nohup` process logging to `/tmp`, and a reboot left the app down until someone ran `./deploy.sh`. The page is then reachable at
**`http://100.120.184.6:8090/`** on our Tailscale tailnet, and the old T7-Dashboard at `:8091`. On the lab
LAN it's also at `10.32.2.135`, but use the Tailscale address. `HOST_ADDR` in `deploy.sh` is only the
address it prints.

There is no CI/CD here. `npm run build`, commit (including `dist/`), push, then
`./deploy.sh` on the host is the entire release process. Forgetting to rebuild ships the
previous bundle, so build before you commit.

### Deploying from another machine (Tariq's PC)

**Source vs deployed.** Tariq's PC holds the source repos: edit, test, build and commit there. The test
laptop holds only deployed copies: never edit code on it, deploy to it. It serves two apps: this one
(:8090, plus the old T7-Dashboard on :8091) and the **QC dashboard** (`~/qc-Dashboard`, :8080, deployed
by that repo's own `scripts/deploy-lab.sh`; see its CLAUDE.md). Keep 8080 free for it.

The app runs on the **lab laptop**: `test-team@100.120.184.6` on our **Tailscale** tailnet (it joined on
21 Oct 2026; before that it was on a separate tailnet, reachable only on the lab LAN as `10.32.2.135`).
Hostname `test-team-IdeaPad-3-15ITL6`, Ubuntu, Node 22 at `/usr/bin/node`; repo at `/home/test-team/aio-test-dashboard`, cloned over HTTPS — the
repo is public, so the laptop pulls without a GitHub key). Moved there from **fw2** (`hwpc02@100.113.189.96`)
on 21 Oct 2026: `server/config.json` and `data/*.json` (plan, auto plan, sweep state) were copied across, fw2's
`aio-test-dashboard.service` was stopped and disabled (its repo and data are left in place, not served), and
the laptop's old `aio-dashboard-forward.socket` (a proxy of :8090 to fw2) was disabled to free the port.
A second working copy lives on Tariq's PC (`tariq@tariq-pw0bk71a`, `~/Projects/aio-test-dashboard`).
To release from there, commit and **push to `main`**, then:

```bash
scripts/deploy-lab.sh             # laptop: git pull --ff-only origin main, then ./deploy.sh
scripts/deploy-lab.sh --dry-run   # connection + "what would go out", changes nothing
```

- "Latest" = what is on `origin/main`. The script refuses to run with uncommitted or
  unpushed local work so nothing is assumed deployed that isn't.
- It needs passwordless SSH from that machine to the laptop over Tailscale
  (`ssh-copy-id test-team@100.120.184.6`, already done for Tariq's PC) and a repo there whose clean state can fast-forward — if the laptop
  has uncommitted edits that clash with incoming changes the pull fails loudly and nothing
  restarts.
- Don't edit files on the server box itself: commit here and deploy. fw2 once had an uncommitted
  `deploy.sh` (the systemd change) that blocked every pull until it was brought into git.
- Afterwards it checks the laptop is on the same commit as `origin/main` and that `/api/status`
  answers on :8090. Overrides: `LAB_USER`, `LAB_HOST`, `LAB_DIR`, `LAB_PORT`.
- `deploy.sh` picks a Node ≥ 20 (PATH, else the newest under `~/.nvm`) **before** stopping the
  running server. This matters over SSH: a non-interactive shell skips nvm and finds
  `/usr/bin/node` first, which on fw2 was v10, which can't run the ES-module server — an early version of
  the script stopped the app and then failed to start it. Now a bad Node aborts with the
  old server still running.
- `server/config.json` (the QA key) and `data/*.json` are not in git. Only the server box has the
  live ones (the shared Cycle plan is `data/plan.json`); copy them only when moving the server, with
  the old one stopped first so two sweeps don't write two diverging plans. Tariq's copy has no `config.json`, so run the backend there only
  after adding one — or just use it to edit and deploy.

## Lab decisions (from our chats, Oct 2026)

What the user (Tariq, for the lab) asked for and decided, so a new session doesn't undo it. Keep this list up to date:
when a request changes a rule here, edit the line (don't add a contradicting one), and add new decisions under their area.

### MDM group
- **The lab's devices are the T7s at the MDM's venue "Hardware"** (the user, 21 Dec 2026: "use venue Hardware instead of group Test
  Cycles"): `LAB_VENUE` / `noteVenue` / `atLabVenue` in `src/lib/device.js` — every full device list (server `/api/devices`, the sweep, the
  browser's direct path, the server's saved last list) records the T7s whose `restaurant_name` is Hardware, and they count as lab devices
  beside `BENCH_ORDER` (still the bench order and the fallback before the MDM answers); KDS / D3 Pro / phones at that venue are not T7s and
  stay out, as do `EXCLUDED_SERIALS`; the Summary screen's Remove still takes a device off. On screen the label is **Hardware** (Overview
  subtitle, Cycle plan calendar), not the group; "HW Testing" stays only the storage label of the data files and the shared plan. That day
  the venue held the same 24 lab T7s as the group, plus 00866 (a T7 silent since 20 Nov 2026, which joins as not reporting).
- **Before 21 Dec 2026: the lab's devices were the dashboard's own list, not an MDM group** (30 Oct 2026, evening: the groups changed again —
  "HW Testing" gone, the T7s spread over Test Cycles, San Jose Office and none — and the page went to a 404 a second time).
  `LAB_SERIALS` (= `BENCH_ORDER`, the user's bench list) in `src/lib/device.js`; `keepDevice` picks them out of the MDM's
  **full** device list (`/api/v1/testdata/devices` with no group) in the browser, `/api/devices` and the sweep, and drops
  `EXCLUDED_SERIALS`. The host-app list is asked for without a group too. The group name ("HW Testing") is now only the label
  the data files and the shared plan are stored under. **A new T7 on the bench goes into `BENCH_ORDER`.**
- **30 Oct 2026: the MDM's "Test Lab units" group became "HW Testing"** (the old name answered 404 and the dashboard showed
  only the error, right after the lab laptop restarted). HW Testing holds the same lab T7s (+ 00848, 00854; 00875 is in no
  group). `GROUP_RENAMED` maps the old name to the new in the browser (`scopeGroup` in `data.js`, rewriting the saved Settings
  value) and on the server (`server.mjs`); the laptop's `server/config.json` and every `data/*.json` were re-labelled
  "HW Testing" (plan.json's group key too) with the app stopped, backups in `data/backup-2026-10-30/`. "Test Cycles" still
  exists in the MDM but holds only 20 of them.
- **The lab's list can be changed on the Summary screen** (the user, 13 Nov 2026: "remove 281 … or add a section in Summary to add a device,
  then show it on Today from that day on"): the **Lab devices** card (`LabDevices.jsx`, last on Summary, collapsible) — devices on the bench
  with Remove (two clicks), an Add box (a serial the MDM knows; `00281` = AT070AABU00281), Removed with Add back, and the log. Kept on the lab
  laptop (`server/labDevices.mjs`, `GET/POST /api/lab-devices`, `data/lab-devices.json`, gitignored) as changes over `BENCH_ORDER`;
  `onBenchAt(serial, t)` in `device.js` applies each from the start of its day: **removed = off Today and the bell from that day, its past
  cycles stay** (`keepDevice` keeps every device ever listed); added = a lab device, on Today from that day. Each change also writes a device
  note. **00281 removed on 13 Nov 2026** (no battery, silent since 26 Oct; the user will say when it comes back).
- **00848 and 00854 are left out everywhere** (the user, 30 Oct 2026: "don't include these in any cycle"): `EXCLUDED_SERIALS`
  in `src/lib/device.js`, filtered out of the device list in the browser (`fetchDevices`), the server's `/api/devices` and
  the sweep — so no cycle, chart, plan, Auto plan, alert or export has them. Add a serial there to drop another.

### How to work
- **After every change:** `npm test`, `npm run build`, commit (with `dist/`), push to `main`, deploy
  (`scripts/deploy-lab.sh`, the lab laptop). Don't ask first; deploying is part of the change.
- The QA key above is to be used without asking again.
- **Write down what the user mentions about the lab** (the user, 12 Nov 2026: "if someone sees today's cycle after a month or two and notices the drain went up, you noted the phone was replaced"): a swap, an early end, a device taken off, a flash — record it unasked as a **cycle note** on that day's plan entry (times from the readings where possible) and as **device notes** when it is about particular devices, then say what was written. The notes are the lab's record; the chat is not.
- **Never drive the user's own browser.** To check a page, use a separate headless browser profile.
- **The lab's cycle sheets** (`/home/tariq/Documents/cycles-record`, CSVs) are inconsistent: use them **only** for
  Drain rate by battery age (`scripts/sheet-runs.mjs` → `data/sheet-runs.json`), never for the plan, Auto or Health.
- Read-only toward the MDM and devices; our own `data/*.json` (incl. `/api/plan`) may be written. **One exception, the
  user's decision (30 Oct 2026): open / close Nugget** (the device's role app) on a lab tablet — Today → Ads on screen
  drop-down, ▶ / ■ in front of each device (`AppToggle.jsx`), asks first, and after a command that worked just flips the icon
  (no ✓; a failure shows "!" with the reason on hover); its rows show just serial and state (no "· since …", no bar; "Other app" for "Another app in front" — the serial never cut off).
  The drop-down is titled **Ads on screen** and its header has **Open on all** → (once sent) **Close on all** (`AppToggleAll`):
  asks first, three commands at a time over the devices listed (the cycle's, taken-out ones excluded), shows "Opening 7 / 22…"
  then "21 of 22 done · 1 failed" (failures on hover); once done it reads **"Open sent to 22 of 22 · 10 on screen now"** (close: "· N still on screen"), what was sent and what the screens show now, the why on hover (the user, 5 Dec 2026: "Opened 22 of 22" above a list with 10 on screen was confusing — 13 tablets answered "opened" at 12:35, then went back to screen off or another app within a minute). It follows the **majority** (most with the app on screen → Close on all,
  else Open on all; the user, 30 Oct 2026), and shows the opposite of a bulk command for 2 min after it while the list catches up. Browser → our `POST /api/app/:serial/open|close`
  (server.mjs: lab devices only via `keepDevice`; **open always opens `aio.app.nugget.uatv2`** — the user, 2 Nov 2026: the host-app
  list sometimes named plain `aio.app.nugget`, and Open on all opened that on some tablets, uatv2 on others; **close** stops uatv2
  and also the Nugget the list names for the device if it is another one; a 502 / 503 / 504 from the MDM is tried twice more) →
  MDM `POST /api/v1/testdata/devices/{serial}/app/{open|close}?wait=true` (`mdm.command`) — **open itself wakes the screen and
  clears the lock screen** (MDM, 2 Nov 2026; until then we sent "screen on" first and the tablet stayed locked); 409 = offline,
  shown as "… is offline — not sent"; every command appended to
  `data/commands.jsonl` (gitignored) with who / when / answer.
  **Open / Close on all runs on the lab laptop** (`runAppBulk` in server.mjs, `GET/POST /api/app-bulk`; 4 Nov 2026: a browser-side
  run was cut short by a server restart and a second click ran two at once — 10 devices never got the close): one run at a time
  (409 while one runs), any browser shows its progress ("Closing 7 / 22…", then "Closed 21 of 22 · 1 failed" for 10 min).
  A command the MDM answers 202 (its 20 s wait ran out) is followed on `GET /commands/{id}` for up to 60 s more; still running
  then = failed ("still running on the tablet"), never counted done. **Nugget can come back by itself after "closed"**: 4 Nov 2026
  00064 / 00089 / 00100 answered "closed" at 11:07 and checked in with Nugget in front ~30 s later — the tablet (or Nugget)
  relaunches it; that's for the MDM / app team, the card shows what the check-ins say.
  **One form for both cards** (the user, 5 Nov 2026: "start at 10 for 3 hours and then off — the menus confuse users"):
  `ActionPlanner.jsx` behind **Open / Close ▾** (Ads) and **WLC on / off ▾** (WLC): **Do** (Open | Close, WLC on | off) ·
  **Start** (Now | At a time) · **For** (Until I change it | 15 min | 30 min | 1 h | 3 h | Custom h + min) · **Repeat** (Once |
  Every day, with a start time) — read back as one sentence ("Turn WLC on on all 19 devices at 10:00 for 3 h, then WLC off at
  13:00 — every day.") above the button. Now + until changed = the plain switch (bulk run); anything else is a schedule job with
  `durationMin`: when it runs, `appSchedule.mjs` adds a one-off opposite job that long after (`endOf`; removing the job drops its
  pending end). WLC's battery rule sits under the form ("Or: WLC off on each device when its battery reaches N %"). The old
  For 15 min / Until I turn it off / at-time menus are gone; Toggle ▾ stays as it was. The Ads side names the app **nugget-uatv2** (the user,
  5 Nov 2026: "not Nugget but nugget-uatv2"; `APP` in `AppToggle.jsx`), in the sentence, confirms and button hovers.
  **Open / Close on all ▾ is a menu** (the user, 3 Nov 2026: "when — now or at a time", and "keep this continuously, as tomorrow
  the cycle starts again"): **Open / Close now**, or **Open | Close at HH:MM, Once | Every day** → Schedule. Timed ones run on the
  lab laptop (`server/appSchedule.mjs`, `GET/POST /api/app-schedule`, `data/app-schedule.json`, gitignored; a daily job moves on
  24 h after each run, a one-off is dropped once run) on the devices listed when it was set, through the same `appCmd` as the
  buttons (logged by "schedule · <who>"); each shows as a chip in the card's header ("Open daily 10:00 ×", hover = last run).
  **Second exception (the user, 2 Nov 2026): WLC on / off** —
  Today → **WLC · load placed** drop-down, a ⚡ switch in front of each device (`WlcToggle.jsx`, asks first, flips at once)
  and in its header (titled **WLC**) **WLC on ▾** (shown while some are off), **WLC off ▾** (while some are on) — each a menu
  **For 15 min / 30 min / 1 h / Custom min** (switched now, back to the other state then: a `hold` job on the lab laptop, header
  "WLC on · back off at 11:45 · Stop", Stop leaves WLC as it is) or **WLC on / off now** (the plain switch, first in the menu; was "Until I turn it off" — the user, 3 Nov 2026:
  "add a now option") — and **Toggle ▾** →
  every 15 min / 30 min / 1 h / custom minutes (`WlcToggleAll`, the user, 2 Nov 2026). The WLC on / off menus also take
  **WLC on | off at HH:MM, Once | Every day** → Schedule (the user, 3 Nov 2026: "like ads"): the same server schedule as the Ads
  card (`appSchedule.mjs`, actions `wlc_on` / `wlc_off`), chips "WLC off daily 01:30 ×" in the WLC header.
  And **When battery reaches N %** → Set (the user, 3 Nov 2026: "at 15 % disable WLC"): a rule on the lab laptop
  (`server/wlcBattery.mjs`, `GET/POST /api/wlc-battery`, `data/wlc-battery.json`, gitignored) checked every minute against the
  MDM's device list — each device on battery at or below N % gets the switch once, re-armed when it is back above N + 10 %
  (recharged), so it holds for every cycle until removed; its **Set** is two clicks, no pop-up ("Click again to set", armed 5 s — 19 Nov 2026: Set did nothing on a browser that blocks the site's dialogs, like Put back on 4 Nov); chip "WLC off at ≤15% · 3 ×" (hover: which devices, when, at what %).
  **What runs on its own shows on the tile** (the user, 3 Nov 2026: "when any process is running, show it"): `useAutomations`
  (`src/components/useAutomations.js`, polls the three endpoints every 30 s) adds a blue "⟳ …" line under the WLC tile (toggling /
  hold / scheduled WLC / battery rules) and the Ads on screen tile (scheduled open / close); the drop-downs keep the chips with ×. **The toggling runs on the lab laptop**
  (`server/wlcToggle.mjs`, `GET/POST /api/wlc-toggle`, state in `data/wlc-toggle.json`, gitignored, survives a restart): first
  switch at once (off if most are on, else on), then the other state every interval, on the devices listed, until **Stop** —
  or an optional **Until HH:MM** (today, or tomorrow if past) when it leaves every device in the chosen **then WLC on / off**
  and finishes (`endAt` / `endState`; the user, 2 Nov 2026);
  the header then reads "Toggling every 15 min · next WLC on 11:45 · Stop". Each switch logged with by "toggle timer".
  Per device / on all: browser → our `POST /api/wlc/:serial`
  `{enabled}` → MDM `POST …/devices/{serial}/wlc` (answers at once; a disconnected tablet takes it on reconnect), logged the
  same way. **A tablet not connected to the MDM** (answer `connected: false`) gets an amber "…" on its ⚡ (hover: "Sent, but … isn't connected to the MDM right now — it switches when it reconnects"), and WLC on / off on all says "· N not connected" (19 Nov 2026: the user found the switches "not working" from another laptop; the log showed every laptop's commands reached the MDM, but most tablets had dropped off it from ~10:50 for a few minutes, and the click looked like it did nothing).
  A row reads "WLC off" when `wlc_status` is -1 (WLC off shows there at once; the pad flag lags minutes).
  **Every device command asks in the page, never with the browser's confirm()** (`ask()` in `src/components/ask.js`, a box drawn on the page; Enter = Yes, Escape / outside = Cancel); **a click in that box never closes the drop-down it came from** (`Stat` in `Primitives.jsx` ignores clicks in `.ask-overlay`; the user, 4 Dec 2026: Yes on a WLC switch closed the WLC list, so the flip couldn't be seen): 20 Nov 2026 the lab laptop's browser silently answered "no" to confirm(), so Open never left it (no line in `commands.jsonl`) while another laptop worked — the same cause as Put back (4 Nov) and Set (19 Nov).
  Screen off is not wired in. Nothing else sends commands.

### Device notes
- **Notes on a device, kept for good** (the user, 6 Nov 2026: "after a week or month or year, if someone wants to see what happened
  to those devices today, they see these notes"): the **Notes** card at the bottom of the device page (`DeviceNotes.jsx`, newest first, add / edit /
  two-click remove), `GET/POST /api/device-notes`; and, not highlighted, **in the "Showing only" bar when a device is clicked** in a cycle's list on Today or a test screen — only the notes written from the cycle's start day to the day after its end, with a link to all of them (`NotesIn`; the user, 12 Nov 2026: "no need to highlight, the user should see them by clicking on the device") (`server/deviceNotes.mjs`, `data/device-notes.json`, gitignored, lab laptop only; lab devices only; removing only hides a note).
- **Device events (Summary → Log an event) are shared device notes** (the user, 16 Nov 2026: "I logged an event for a device in Summary and
  then searched the device — nothing is showing there"): they used to live in that browser's IndexedDB only, and App passed Summary an empty
  list. Now `src/lib/events.js` saves each as one device note per device named, with `event: { type, severity, at, note, group }` (`group` =
  the event's id), on the lab laptop; `GET /api/device-notes?events=1` lists them for Summary, `POST { removeEvent: id }` removes one. They
  show on the device page's Notes (type, severity, the event's own time) and in the cycle click bar (`NotesIn`, by the event's time). A
  browser's old local events are moved to the server the first time it reads the list.
- **6 Nov 2026, boot loop test** (the notes as written are on each device; this is the copy in git). **New firmware, shutdown voltage raised to 3400 mV**, to test
  whether the voltage drop / cut-off is the main cause of the boot loop; each device is flashed, then drained several times: 00044, 00077, 00089, 00122,
  00142, 00226, 00387, 00429, 00485, 00606, 00790 (not put on charge after 5 Nov's cycle, reporting v2.2.001) and 00080, 00280, 00833 (reporting v2.2.003 before the flash).
  **Not flashed, Restaurant Case again:** 00064, 00100, 00172, 00188, 00231, 00232, 00318, 00442 (on charge from ~00:05, v2.2.001). 00281 has no battery (silent since 26 Oct): no note.

### Firmware tests
- **A device on a firmware test is not part of the bench** (the user, 6 Nov 2026): `data/fw-tests.json` on the lab laptop (`server/fwTests.mjs`, `GET/POST /api/fw-tests`,
  gitignored; `src/lib/fwTests.js`, `onFwTest` from `startedAt` until `endedAt`). While on one it is left out of Today's cycle (charge or test, list and charts), Auto's benches and the
  Charging Cycle; its drains have no plan entry, so they fall under Old cycles and stay on its device page.
- **Reproducing Boot Loop** (`boot_loop`, `span: true` in `TEST_TYPES`; the user, 10 Nov 2026: 00142, 00077, 00387, 00280, 00122 charged to 3-4 %, then discharged, again and again): no run ever starts full, so the detector finds none. Each device listed on the entry counts as **one run**, first to last reading inside the entry's window (`spanRun` in `curves.js`, `spanRunsFor` in `adapt.js`), with Drain over only the time the battery was falling; none of the rules for a discharge apply. Live from the readings, kept for good by the sweep 1 h after the entry ends (`span:<id>:<serial>` in `curves.json`). Set by hand; Auto never guesses it.
- **Today:** a section per test running now, named after the test, last on the page (`FwTestsToday`): firmware, part tested, why, and each device with the columns of Devices today except **Drain** (taken out the same day: Drain with WLC / without WLC stay; the user, 10 Nov 2026; timed from its own latest drain or charge, `latestRun` in `window.js`), plus Firmware now, Last seen and the **App** ▶ / ■ and **WLC** ⚡ switches of Today's tiles (same commands, same confirm, lab devices only). Shown from
  when the test is set, not only once the day's cycle starts, so the page explains why those devices are missing.
- **A device on a firmware test can still be put in a test by hand** (the user, 10 Nov 2026: 00226, 00089, 00429, 00080, 00833 ran down on a load, WLC on Load): a plan entry listing only such devices takes their runs. It is not the bench's cycle (`benchDecls`, so the bell and the bench's Today ignore it), and Today has a **Show cycles** row of tick boxes above the cycle, one per cycle running: **every cycle running is shown**, stacked (the user, 4 Dec 2026: "I told you many times, if multiple cycles are running show all on Today"; until then it opened on the cycle with the most devices only); a tick box only hides one, a cycle that starts later shows by itself, and each shown cycle is a full section; **the bench devices a bench cycle for some serials doesn't list get their own section** (`rest` in `TodayView.jsx`: 4 Dec 2026, Ads only on 00485 / 00606 / 00790 while the other 20 were on charge, and Today showed only the 3) — the Charging Cycle while most of them are on charge, else their run with no test named (heading, tiles, charts, Devices today), stacked, **also beside a cycle that ended but is still held on Today, from one device up, any that checked in since that cycle started** (the user, 13 Dec 2026: "show all the cycles running" — the held 11 Dec WLC + Discharge on 18 devices was the only section while 00188 / 00485 / 00606 / 00790 ran or charged), and **while the rest have their own section, the bench's section holds only its cycle's devices** (`cycleOnly`; 14 Dec 2026: the 4 on charge made the bench's section a second Charging Cycle); once most of the cycle's own reporting devices are back on charge there is no split, one Charging Cycle for the bench (`cycleCharging`), the bench first, the firmware table last, always shown (the user, 10 Nov 2026: "add all these in today's cycle", then not tabs, then tick to show; not remembered after a reload; `sides`, `choices` and `CycleSection` in `TodayView.jsx`; the iPhone card and held take-outs belong to the bench's section only).
- **11 Nov 2026, the whole lab on Reproducing Boot Loop** (21 devices: every one reporting, firmware test or not; 00044 / 00281 silent): one hand entry, 09:00–23:59, with the user's note (each device restarted at least 5 times: powered off, charged to 1 %, off the charger until it powers off, charged to 1–2 %, again). A bench entry that names firmware-test devices by serial keeps them in the bench's section on Today (`benchDevices` in `TodayView.jsx`); in a `span` test devices back on charge don't turn Today into the Charging Cycle, and the bell raises nothing (`findOddOnes`).
- **Reboots** (the user, 11 Nov 2026: "how many times each device rebooted"): in a `span` test, Devices today has a **Reboots** column after Against plan — the lab's own count, typed into the cell (click, digits, Enter or leaving the box saves; empty clears), kept on the plan entry as `reboots: { serial: n }` (`setReboots` in `plan.js`), so it is shared and stays with that day's cycle. 11 Nov's counts came from the user in chat. That test screen has **no Drain by hour** chart (the battery chart takes the row; the user, 12 Nov 2026: its up-and-down hours were "confusing"). 11 Nov's cycle ended at **17:00** (the user: "the cycle ended around 5 pm when the devices were put on charge"; its saved runs in `curves.json` were cleared and rebuilt by the sweep — a span entry's end changed after the sweep saved it needs the same). Once the cycle is over, the counts show on the **Reproducing Boot Loop** test screen's Every cycle table (**Reboots** column, `reboots` on the cycle from `spanRunsFor`; the user, 12 Nov 2026).
- **AT070AA2600030 and AT070AA2600037** (validation-build T7s, another serial prefix, no MDM group) were on the bench for 11 Nov's boot loop test and in `BENCH_ORDER` for a day; **taken off the lab list on 12 Nov 2026** (the user: "remove 030 and 037"), so they show nowhere. Their reboot counts stay in 11 Nov's plan entry, unseen.
- **A firmware test can be set for one day** (`endedAt` that night): Today's section shows a test while `now` is between its start and end, and **tests with the same name share one section** (devices together, described by the one started first). 11 Nov 2026 (the user: "add all devices here for today"): a second "Testing FW + reproducing boot loop issue" for 11 Nov 00:00–23:59 with the 13 devices not already on it, so the section lists all 23; they leave it on 12 Nov.
- **The firmware test ended 11 Nov 2026, 23:59** (the user, 12 Nov: "release all the devices … there will be no test today"): both "Testing FW + reproducing boot loop issue" entries end then, so from 12 Nov every device is back on the bench (Today, Auto, Charging Cycle) and Today has no firmware section; the record stays on the Cycle plan's Firmware tests card.
- **17 Nov 2026 was Reproducing Boot Loop too** (the user, 19 Nov: "yes add it as reproducing boot loop"): nothing on that day started full, so Auto named
  nothing and the day was missing from the Cycle plan. A hand entry (`D-mwn8e68sfmgd`, `keepTest`), 09:00–16:40, all 22 lab devices, its note from the
  readings: drains on a load and with none near empty, a charge to ~11 %, and the reflash to v2.1.041 (12:41–13:29) then v2.2.001 (14:28–15:50).
- **Cycle plan:** the **Firmware tests** card at the bottom (`FwTestsLog`): each test's dates, firmware, part tested, why, result and devices (links); add, edit, End test (the devices go back to the bench), two-click remove.
- **6 Nov Restaurant Case:** a hand entry for the 8 devices not flashed, planned 10:00–23:59 (the start time is an assumption; the lab has been starting ~10:05), with a note.

### What counts in a test
- **An entry with `endsRuns: true` ends its runs at its end time, as finished runs** (`endAt` in `planFor`; the user, 6 Nov 2026). Set by hand on 5 Nov's cycle
  (`A-mw330dpc`: Auto called it WLC + Discharge; the user: Restaurant Case, over at 23:59, by Tariq, `auto` dropped), as 11 devices stayed off the charger for the boot loop test:
  they count as complete 14 h runs, not "ran past the 14 h cycle" (which is still the rule without the flag).
- **Nothing before 25 Sep 2026** counts in any test (`PLAN_FROM`); earlier runs are Old cycles.
- **Counts are cycles (bench runs), not device runs**: 15 Restaurant Case cycles of ~16 devices read
  "15 cycles · 24 devices", never "235" / "255" (`cyclesText`; GroupedColumns takes a group's `nText` for its tooltip).
- **A device that behaves differently from the test is not in the cycle** (no load in hours 1–3 of a Restaurant Case,
  a load still on at hour 5+, past 14 h + 2 h slack, idling under 2 %/h). It **keeps its data up to the moment it left**
  (`planFor` → `cutAt`), shown as "· left cycle" with the reason on hover. A device starting up to 3 h late is still in.
  **It never disappears from that cycle** (2 Nov 2026), however early it left: the test screen's **Left the cycle** card lists
  it with ▸ Full run, its whole run as it happened (not counted).
- **A device on the cycle's bench that didn't start full is still in the cycle** (the user, 24 Nov 2026: "devices that are not in the cycle should
  also be on Today, and later in that cycle when it is viewed"; 23 Nov's bench had 00429 at 94 %, 00089 at 78 %, 00318 at 49 %, 00387 at 41 %, and
  Auto listed only the 18 at 100 %): Auto's `runsFrom` also keeps **`partial`** runs — off the charger below 95 %, or a load placed on a device
  already on battery — which never make or name a bench, but join its device list (`also` in `benchesFrom`), so Today lists them. On the test screen
  a device an entry lists with no run of its own gets one from its readings (`partRun` in `curves.js`, `partRunsFor` in `adapt.js`; stored by the
  sweep 1 h after the cycle ends as `part:<id>:<serial>`), with **`partialStart`** (its start %), the CSV's Left the cycle column, and out of the
  whole-run averages (`incomplete`). The 95 % rule for what is a cycle stays.
  **They are listed apart** (the user, 24 Nov 2026: "there should be a separate drop-down for devices that weren't in the cycle"): on Today a
  **Not fully charged at the start (N)** drop-down after Devices today, closed by default, no description in its title row (the user, 17 Dec 2026) (device, off charger, battery then / now, drain, state;
  a click charts it alone), and they are out of Devices today, the charts and the bench's figures (`notFull` in `TodayView.jsx`, `notFullAtStart` in `window.js`: off the charger
  **below 100 %** on Today — the user, 17 Dec 2026: "show all that are not 100 % even if it is 99 %"; the test screens' card still follows the detector's 95 %); **When every device of a cycle started below 100 %, none is set aside** and all count as normal (the user, 24 Dec 2026: the second Restaurant Case's 5, off weak chargers at 45–95 %, showed no battery, graph or list); on each test screen a **Not fully charged at the start** card after Left the cycle (`NotFullStart.jsx`), and out of Every cycle.
- An hour without readings is neither WLC active nor inactive (null), never filled from the run's flag.
- **Devices in one cycle can leave the charger at different times** (the user, said more than once; 30 Oct 2026: "be careful
  with it"): every per-device rule — load hours, cycle length, short cycle, drain, the iPhone card's hours — uses **that
  device's own start**, never the bench's. Any change to such a rule gets a test with a device starting 1–3 h after the
  bench (see the late-load test, which also has a device unplugged 2 h late).
- **A device whose load the lab ran its own way is left out of the Restaurant Case's WLC active / inactive figures** (the user,
  3 Nov 2026: "if a device has no load at the start it isn't in the Restaurant Case, why is it in the graph"): `ownLoad` on the
  cycle (= `noLoadCheck`, 30 Oct's 17 gap devices) keeps it out of Drain by hour's WLC bars (`hourlyProfile`, `hourContributors`)
  and the WLC drain tile; it is still in the cycle (curves, table, cycle count).
- **A plan entry can list devices whose load the lab ran its own way** (`noLoadCheck: [serials]`; the user, 30 Oct 2026: "add
  the 30-minute gap devices also in today's cycle"): their load hours aren't checked (`skipLoad` in `plannedTest` /
  `leftTest`), so they stay in the cycle instead of going to Old cycles or "left cycle". Set on 30 Oct for every bench
  device except 00064 / 00280 / 00790 / 00606 / 00485 (the load-3-h ones). Hours, drains and curves still come from their readings.
- **A run whose load went on late starts then** (the user, 30 Oct 2026: on 29 Oct 00064 / 00280 were "not there"): off the
  charger at 10:00 with the bench but idle (no load, no drain) until the load went on at 11:30, they were filed under Old
  cycles for "no load in hour 1". `adaptCycle` now starts a discharge at its first slot with ≥ 5 min of load when hour 1 had
  none, that load came 45 min – 3 h after it left the charger, and it fell ≤ 2 points before it (`lateStart` on the cycle);
  its curve is shifted to match. Runs that drain from the start never move (a 14 h Restaurant Case can't turn short).
  Guarded by the test "a Restaurant Case whose load went on late …" (the 29 Oct case, rebuilt from 15-min slots; also checks
  that a run draining from the start keeps its start, and a run with no curve yet isn't read as "no drain").
- **`wlc_status`: 1 = load placed (charged), 2 = load misplaced (on the pad, not charged), 0 = no load, -1 = not known / WLC off**
  (the user, 25 Nov 2026: "you are confusing load placed with pad misplaced" — until then every value > 0 was a load). A load on the pad =
  `wlc_status` 1 only (`padLoad` in `src/lib/pad.js`, used wherever wlc_status is read; `padMisplaced` / `padText` beside it): Today's **WLC · load
  placed** reads "Load misplaced" for 2 (on top, amber, counted in the foot), the firmware table "On · load misplaced", the bell raises "load misplaced
  on the wireless pad" for any device, the CSV's Wireless pad column says load placed / load misplaced / no load / not known; `hours.json` went to v 4
  (rebuilt from the whole history). **-1 is not a
  load** (the pad's error / not-known code), and in the 15-min slots **a lone reading with a load between two without is a
  blip** (`dropLoneLoads`). 26 Oct 2026: the Idle Cycle's per-hour CSV showed 12 and 6 min of load on 00485 / 00606 on
  19 Oct — 00485 from two -1 readings, 00606 from two lone 2s. `hours.json` went to v 3 so the server rebuilt it.
- **Whole-run averages count only the devices that ran the cycle with their bench** (the user, 21 Oct 2026: "if 20 of 24
  reach 14 h, include those, not the ones taken out"): `incomplete` (left the cycle part-way, any test, or a short
  fixed-time run) and running runs are left out of Avg cycle time, end battery, drain and peak temp (`finishedRuns` in
  `kpis` / `compareBy` / the per-device rows); their hours still count in Drain by hour, the WLC drains and the curves,
  and they are listed in the Avg cycle time tile's drop-down.
- **Complete vs short (fixed-time tests, Restaurant Case 14 h)** — the lab, 21 Oct 2026: a run within 30 min of the cycle
  time (`FULL_CYCLE_MARGIN_H`, ≥ 13 h 30 m) is a **complete cycle and counts as 14 h** (`duration` = 14, the real time in
  `ranH`, on hover and in the CSV's "Ran (h)"); anything shorter is a **short cycle — alarming**: `short: true`, red
  "· short" in Every cycle, listed in the **Avg cycle time** tile's drop-down (device, date, ran, why; no tile of
  its own — the user, 21 Oct), left out of Avg cycle time (as is a cycle still running)
  (`kpis`, `compareBy`, per-device rows), and on the **bell** while it happens (`alerts.js`: back on charge from 1 h in
  until 13 h 30 m, any number of devices; it replaces the "on charge" odd-one alert for that device). A device that left
  the cycle part-way is a short run too.
  **A planned fixed-time cycle the bench ended early still counts, as short** (30 Oct 2026: back on charge after 7.6 h at
  ~35 %; the user: "today's cycle was short"): the detector files a run recharged before 8 h above 20 % as *interrupted*,
  so `adaptAll` adds those (`cutShort`) when they started ≥ 95 %, ran ≥ 3 h (`SHORT_RUN_MIN_H`) and a planned cycle of a test
  with a set cycle time covers them. A run that started below 95 % still isn't a cycle (00280 that day, off the charger at 89 %).
- A run only takes a test of its own kind: a discharge is never a Charging Cycle, a charge never a discharge test.
- **Every charge since 25 Sep is a Charging Cycle** (the daily recharge), shown as battery **gained**; on the Overview,
  and in the Cycle plan's All cycles only when **Show charging cycles** is ticked.
  A charge **running now** counts too, from any level (`runningCharge` in `adapt.js`, from the live readings; the sweep
  keeps only ≤ 30 % → ≥ 90 %): on charge now, ≥ 3 points gained, no stored charge covering it — an in-progress Charging
  Cycle, left out of averages like any running run (the user, 28 Oct 2026: devices back on charge while the rest of the
  bench still ran its Restaurant Case should show under Charging Cycle). It drops off once unplugged unless the sweep keeps it.
- **Idle Cycle** (606, 485 from 16 Oct): set by hand by the lab from now on; Auto never guesses it.
- A plan entry for some devices covers only those devices.
- OS is **Android 15** for every cycle since 25 Sep (the MDM reports none); the OS tile counts devices, "Since 25 Sep".
- No ageing seen up to ~100 cycles (load drain flat at ~11.5 %/h; the 12 / 11 / 12 / 11 pattern between age bands is noise).

### Restaurant Scenario (was Market Scenario)
- **Renamed Market Scenario → Restaurant Scenario** (the user, 17 Dec 2026); the id stays `market`, so every plan keeps its test. Device notes
  written before then still say "Market Scenario" (they are the record, left as written).
- **WLC pattern** (the user, 17 Dec 2026, from the lab's sheet `restaurant_random_log_seed20261019.xlsx`: a 5W WLC tester on 14 pads, load on
  for single 15-min slots at random times, 3 h in all, 10:00 → 21:30, none until 04:00): Today → **WLC** drop-down → **Pattern…**
  (`WlcPattern.jsx`, logic in `src/lib/wlcPattern.js`, tested; mockup `wlc-random-demo.html`). **Pattern from: Random | The lab's sheet**, with what
  the choice means in a box under it (the user, 17 Dec 2026; a separate first screen was tried and undone the same day: "the UI was good earlier").
  The dialog is drawn on `<body>`, so `Stat` (Primitives.jsx) ignores clicks in `.modal-backdrop`: else the drop-down closed and took the dialog
  with it ("on click nothing happening"). **Random** (start, cycle length, total load,
  each load 15 / 30 / 60 min or mixed, gap, "loads only until", seed — the same seed gives the same times; same times on all or each its own)
  or **the lab's sheet** (.xlsx / .csv read in the browser, `src/lib/xlsx.js`, no library: Serial / Clock Time / Load Type, a row with a load =
  WLC on for its slot). Preview (strip + times), devices ticked (reporting ones by default; **All** / **All reporting** / **None**). Schedule = one **pattern** on the lab laptop
  (`addPattern` in `server/appSchedule.mjs`, `POST /api/app-schedule { pattern, steps, by }`: one-off wlc_on / wlc_off jobs, devices switched at
  one moment in one job); a chip "⟳ Pattern · next WLC on 12:30 · 9 of 24 left ×" in the WLC header, **× cancels the rest and turns WLC off** on
  its devices (`removePattern`, `then: 'wlc_off'`). A start up to 1 h ago runs from now (loads over are skipped, one under way starts at once).
  Ticked by default: a **Restaurant Scenario** hand entry (`keepTest`, the pattern as its note, `wlcPattern` = the pattern id) and a note on each device.
- **The lab's what-if runs are their own test** (the user, 9 Nov 2026), `market` in `TEST_TYPES`, kept out of Restaurant Case's averages: the user gives the WLC on / off times (from a sheet or in chat), the same for every device in the cycle, run once, no battery trigger for now (several days and battery rules may come later). Each step is a one-off `wlc_on` / `wlc_off` job in `server/appSchedule.mjs`, and the cycle needs a hand entry in the plan **before it starts**, or Auto names the bench first. Its Drain by hour has WLC active / inactive bars (`WLC_BAR_TESTS`), an hour counting as active when a load was on for at least half of it.

### Auto plan
- 16 Oct was a **Restaurant Case**, not WLC on Load: no whole-run call before 5 h of running; with a load on the pad the T7
  can say `charging` while falling, so a charge ends a run only once the level stops falling; a bench is running only
  while most of its devices are; an entry covering under half a bench isn't that bench's.

- **28 Oct 2026**: Auto called the bench a Restaurant Case, but 12 devices ran the lab's WLC / load toggle experiment (load or WLC
  switched every 15 min, which passes the Restaurant Case rule "≥ 1.5 h load in the first 5 h"). At the user's word the entry
  (`A-mvrqivk0`) was set by hand to **00790, 00606, 00485 only** (`auto` dropped, by Tariq), so Auto leaves it alone;
  the other 14 of that bench are on it as taken out at 11:30, reason **WLC testing** (the user: show them in Taken out).
  **27 Oct 2026** (back on charge after 8.4 h, toggle experiment from 15:00) stays an **incomplete Restaurant Case** (the
  user's choice): one cycle, its hours count, every run short and out of the averages.

- **21 Nov 2026 Ads only, still running on 22 Nov** (the user): every lab T7 stopped checking in at 04:04–04:09 on 22 Nov at 36–41 % (the MDM was up), and
  Auto ended the cycle there. Entry `A-mwq00qo0` set by hand (`keepTest`, `auto` dropped, by Tariq) to run to 22 Nov 23:59, with a cycle note.
  **All 21 devices count in it** (the user, 23 Nov: "the cycle was completed, the MDM went down"): the entry has **`lostEnd`** (the reason), so a run
  that went silent above 5 % (the detector's `offline`) inside it is kept as the cycle's, with `endUnknown` on it: "· end not recorded" in Every cycle
  (the reason on hover) and the CSV's Left the cycle column, and out of the whole-run averages (`incomplete`), since its time and end battery stop at
  the last reading. 6 devices reported to the end (10:53–12:36 on 22 Nov, 2–7 %); 15 stop at 04:03–04:09.

### Average, not P95
- Every figure over many cycles is the **average**. P95 (on the bad side, Excel's `PERCENTILE.INC`, with an Average / P95
  switch in the filter bar) was built on 21 Oct 2026 and **reverted the same day at the user's request** (commit 4a70045,
  reverted by the next one). If P95 is wanted again, `git revert` the revert rather than rebuilding it.

### Wording and layout
- **WLC active / WLC inactive**, never "Pad on / off" (`padState` values, legends, KPI cards, headings "WLC").
- Overview order: **Restaurant Case, WLC on Load, Ads only, Charging Cycle**, (Idle Cycle, others), **Old cycles last**.
- **No table views under Drain by hour of the cycle** on any test (it repeats the bars), and no chart description there.
- No Health tab: Battery health is the Summary's last card. On Summary, **Drain rate by battery age** and **Battery
  health** are collapsible cards, closed by default (their pickers show once opened).
- Header, right to left: the **Live** pill is the rightmost item, then the theme button and the bell.
- **Reset filters** is highlighted only while a filter is set (`hasFilters` in `FilterBar.jsx`). Old data sits in the Live pill's panel, not the header row.
- Test screen: no "Cycle time by build" strip; the battery chart and Drain by hour share one row.
- Every graph opens on **the average** (Today, Thermal).
- Devices ticked in the battery chart also filter Drain by hour, with a "Showing only" bar; the Every cycle table
  follows the ticked devices; the per-device table averages each device over all its cycles.
- Drain by hour tooltip: device count beside WLC active / inactive; its cycle list has a WLC column.
- Bar charts (`GroupedColumns`): an hour's bars are centred under its label, whichever measures it has (one bar
  alone sits centred, not in its slot of two).
- Restaurant Case tiles: one **Avg drain · WLC active** tile whose drop-down gives **WLC inactive** (from the cycle's hours; the
  user, 3 Nov 2026: two tiles → one, and not the whole-run average), "Avg device peak temp".
- Battery temperatures say **device** wherever room temp is near (the user, 3 Nov 2026, "to avoid confusion with room temp"):
  test screen tile "Avg device peak temp" (the user's wording, 3 Nov 2026; "hottest 64.8 °C" below), its tables "Peak device temp"; Today's list "Device temp now" / "Peak device temp". Stat tiles stay
  one line each (tight padding, no gap between value and note); tooltips stay by the cursor.
- Every cycle: **Drain with WLC / without WLC** columns. Export CSV → **This table, as shown** or **All devices, hour by hour**; the latter first asks
  which devices (all ticked).
- Device page: average battery temperature beside the peak.
- **Comparison → Compare by: Firmware · Build · Device · Cycle** (the user, 31 Oct 2026: "compare two cycles of Ads only"): Cycle =
  one bench cycle (`benchCycles`), labelled by its start "2026-10-29 10:00", newest first; pick 2+ in "Cycle to compare".
  Under the battery curve, **Show table view**: one row per device × run of the chosen groups (device, group, firmware, started,
  cycle time, start, end, drain, peak temp, note: running / short / left cycle / ads stopped), sortable (the user, 31 Oct 2026);
  in Every device it lists only the devices ticked in the chart's Devices picker.
- The MDM's lifetime battery-cycle count is labelled **Cycles** (tile, Today's list, Summary, Battery health), never "Lifetime cycles (MDM)" (the user, 27 Oct 2026).
- **The page must not freeze** (21 Oct: "the whole dashboard sometimes lags" — `adaptAll` re-ran on every new batch of
  readings and froze it 1–6 s): in `adaptCycle` a cycle reads only its own readings and 15-min slots, found by binary
  search (`rowsBetween`, `padMeasured`), never a scan of the device's whole history. Profiled with a headless Chromium
  CPU profile: 17.4 s → 1.6 s of CPU over the same 2 min, longest freeze 6 s → 0.6 s.
- **A part whose data hasn't fully loaded says so, there, and is fetched again** (the user, 22 Oct 2026): every data file
  is its own part (`PARTS` / `loadPart` in `fleet.js`: curves, hours, drops, readings, sheet runs), retried 3 times (2 s,
  6 s, 18 s); a failed reload keeps the copy loaded before; 404 = not built yet. Devices whose readings didn't come are
  fetched again after 15 s, 3 rounds (`window.js`). `src/components/PartStatus.jsx` shows it in the card that uses it —
  spinner "Loading the battery curves (try 2 of 3)…", or "Couldn't load … · Retry": the battery / drain-by-hour charts and
  Every cycle on a test screen, the Overview above its cards, Today above its tiles, Thermal, Comparison, the device page,
  Drain by battery age, Battery health. Nothing shows once all is in.
- **An empty answer from the MDM never wipes the stored cycles** (19 Nov 2026, 15:05: the device list came back with 0 devices once, the sweep
  saved that, and the next one rebuilt only its 14-day window — every cycle from 6 Oct to 5 Nov disappeared, among them 24 and 31 Oct's Ads only):
  `sweep` throws when the MDM lists no lab device (the previous `data/topup.json` stays), and a device missing from one answer keeps its stored
  entry. Restored on 23 Nov 2026 from `data/backup-2026-10-30/topup.json` (cycles before 26 Oct) plus a sweep re-reading the MDM from 26 Oct.
- **A slow MDM never blanks the page** (18 Nov 2026: the MDM's device list took 10–30 s and timed out, and the page showed only "The MDM answered The operation was aborted due to timeout" with nothing under it, until a reload): `/api/devices` answers with the last list it got (`data/devices-last.json`, up to a day old, header `x-devices-stale`) when the MDM fails, and the page's first device list is tried 3 times, then again every 30 s (`devicesWithRetry` / `boot` in `fleet.js`).
- **While the latest data is still coming, say so** (the user, 26 Oct 2026: Today drew the stored copy, then changed a few
  seconds later): a thin progress bar along the header's bottom (`SyncBar.jsx`; readings devices done / devices from
  `getProgress` in `window.js` — its own store, so a tick doesn't re-run `adaptAll` — plus the data files), with a label
  "Fetching the latest readings · 7 / 24 devices" on the page's first fetch; the 5-minute top-ups only move the bar. Until
  that first fetch ends, cards with `PartStatus window` add "Showing the readings stored in this browser · fetching the latest".
  Today with no readings yet in the browser says **"Finding today's cycle…"** (no tiles), never "No test set · Not started".
- **Charts must stay smooth on hover** (21 Oct: "too much lag"): a pointer move re-renders only the crosshair and
  tooltip — lines, dots, axes and legend are `useMemo`'d (`staticLayer` / `legendBlock` in `t7charts.jsx`, `lanes` and
  `smoothed` in `charts.jsx`), pointer updates are coalesced to one per frame (`usePlotPointer`), the nearest reading is a
  binary search. Keep it that way in any new chart.
- **Cycle notes** (the user, 29 Oct 2026, "just for the record"): a note on a planned cycle (`note` on the declaration,
  `setCycleNote` / `cycleNote` in `plan.js`; Auto keeps it when it refreshes its entry). Today: "+ Add a note to this cycle"
  under the heading, shown with ✎ edit; the test screen lists its cycles' notes above the charts (a click picks that cycle)
  and shows the picked cycle's note in the "Showing only" bar. 29 Oct's: 00064, 00280, 00790, 00606, 00485 had the load the
  first 3 h; the rest had it with 30-min gaps.
- Take out: the reason list is fixed (`TAKE_OUT_REASONS`; **WLC testing** added 28 Oct 2026 at the user's request); a note never becomes a new reason.
- **Take out works before the test is known** (the user, 27 Oct 2026: "why is it not showing take out"): on a bench running
  with no plan entry yet ("Cycle running · test not known yet"), Take out / Put back keep the record in `data/phone.json`
  (`outs`, `pendingOuts` / `setPendingOut` in `phoneLog.js`); the device leaves Today's charts and list at once, and as soon
  as a plan entry names that cycle (Auto or a person) Today moves each held take-out onto it (`takeOut`, keeping its time).
  **A cycle note works before the test is known too** (the user, 4 Nov 2026): held per cycle day in `data/phone.json` (`notes`,
  `pendingNote` / `setPendingNote`), shown and edited on Today the same way, and moved onto the plan entry (after any note it has) once one names the cycle.
  **Two saves of one cycle at once keep both** (`mergeDecl3` in `plan.js`, used by `planSync.js` on a 409, against the copy last seen on the server): field by field, take-outs and reboot counts per device (the user, 12 Nov 2026: a take-out "got back in by itself" — an edit to the same cycle seconds later replaced the whole entry). **A save that didn't reach the server is never dropped**: until a push succeeds the group is `dirty`, the minute's pull lays the unsaved change over the server's copy instead of replacing it, and sends it again (a deploy restarting the server made the take-out's save fail, and the next pull wiped it). **The last change wins whatever the clocks say** (`bumpPast` in `phoneLog.js`, browser and server; 4 Nov 2026: Put back did nothing —
  the take-out came from a browser whose clock ran ahead, so the put-back's `mod` was "older"). Same for iPhone cells and starts.
  **Put back is two clicks, no pop-up** ("Click again to put back", armed 5 s): a browser that blocks the site's dialogs answers
  `confirm()` with no, silently — that was the rest of the 4 Nov "Put back not working".

### Today
In order: the planned cycle running now → a bench off the charger whose test isn't named yet, **"Cycle running · test
not known yet"** → most devices on charge, **Charging Cycle** → a cycle that **Ended** ≤ 6 h ago → next planned →
"No test set" (which times no run).
- **The last cycle stays on Today until its devices go on charge** (the user, 6 Dec 2026, about an Ads only that ended 14:00 and read "No test set" at
  night: "the cycle should change when the device put on charge"): past `RECENT_H`, the latest ended cycle (up to 6 days back) is kept (`held` in
  `TodayView.jsx`) until at least half its devices have been recharged (`rechargedSince` in `window.js`) or the next cycle starts; devices on charge
  now show the Charging Cycle at once. "N devices reporting" counts check-ins within 15 min (`liveN`).
- **Two bench cycles at once, for different devices** (the user, 24 Dec 2026: "there are two restaurant case cycles running today" — 16 devices from 12:19, and 00064 / 00231 / 00833 / 00875 / 00080 off the charger at ~17:57 on a second Restaurant Case, `D-c0pi24sp4kuz`, WLC on 3 h from 18:41): `parallelAt` / `withoutParallel` in `plan.js` (tested) — of the cycles whose window holds now, the one with the most devices is the bench's; one for other serials only (sharing none) is its own section on Today (in `sides`), and the bell judges the bench's. Until then the latest declared took the bench's place (`cycleAt`), and the 16 showed as an unnamed "Bench" section. **A cycle beside the bench leaves Today once most of its reporting devices are back on charge** (25 Dec 2026, 07:07: everything went on charge and both Restaurant Cases still showed; the user: "show one cycle now charging"), so the bench is one Charging Cycle. That morning Auto had also renamed the 16-device entry (`A-my188aw0`) WLC + Discharge on Ads, as it ran past 14 h to 6–13 %; set back by hand to Restaurant Case (`keepTest`, `endsRuns`, ending 05:11 when the ads closed), with a cycle note.
- **All devices now** (the user, 13 Dec 2026: "in Today all devices should be showing, which devices are doing what"): a drop-down **last on Today**,
  closed by default (the user, 14 Dec 2026: "move all devices drop down to the bottom end"; `AllDevicesNow.jsx`), every lab device in bench order — Doing (the section / cycle it is in, "· ended 01:33 Dec 12" for a held one,
  firmware test, taken out of …, off the lab list, not in a cycle), State (on charge / on battery / powered off (ran down) / not reporting), Battery,
  App, WLC (`padText`), Last seen; the serial opens the device page. Above it, under Show cycles, a **Devices now** row of chips in the same style
  (the user, 14 Dec 2026): each state with its count (On battery, On charge, Powered off (ran down), Not reporting, Not in the MDM's list); a click
  opens the drop-down at the bottom on that state only and scrolls to it, a second click shows all again.
- **Still on the charger after the cycle started** (the user, 4 Nov 2026: 00485 / 00606 / 00790 sat on charge an hour into the
  cycle and nobody noticed): once a discharge cycle has run 10 min (named or not), every reporting device with `charging` true
  gets an amber banner above the tiles ("3 devices are still on the charger — the cycle started at 10:59: …", serials clickable)
  and an amber row in Devices today with "still on charger" in Off charger (`stillCharging` in `TodayView.jsx`).
- **Most devices on charge shows the Charging Cycle until the next planned cycle's start time** (6 Nov 2026), not from 2 h before it, when it read "Planned · 0 devices reporting".
- **Back on charge = the cycle is over**, whatever end time the plan gives it (the user, 30 Oct 2026: "once the device is
  put on charge the cycle ends there" — a Restaurant Case planned to 02:29 still showed at 21:21, its devices on charge since
  ~20:30). A planned cycle running now gives way to the **Charging Cycle** once most reporting devices are on charge and
  went on it at least 1 h after the cycle started (`backOnCharge` in `TodayView.jsx`).
- A bench's start is when the **charger flag switches off** (≥ 90 %, within 20 h), even while every device still reads
  100 % (21 Oct: right after off-charge it showed "No test set · Running for 11h 57m" from the night before). The charts
  start at that day's cycle start (the bench off the charger, ~10:00), not before.
- Drain rate and "Reaches 20 %" show only once ≥ 3 devices (or half the bench) have a rate.
- **Drain rate** is one tile; its drop-down splits it into **WLC active** (a load on the pad) and **WLC inactive** (no load) —
  `drainSplit` in `window.js` (`active` / `none`): each gap between readings counts for its first reading's `wlc_status` —
  so a Restaurant Case's 3 h of load and the rest aren't one blended number. It had a third row, "pad on, no load" vs
  "pad off" (Ads only), until 2 Nov 2026: the T7s' readings carry no `wlc_charging`, so every no-load hour fell under Ads only
  and the other row was always — (the user: "b and c are the same"). Rows show just the label and rate, no description.
- Battery chart (Average): the **end labels** at the right (highest, average = middle device, lowest) are buttons: a
  click switches both charts to Every device with only that device ticked. The legend's **Highest device / Lowest device** do the
  same, with no serial shown (it is on hover; the user didn't like serials in the legend).
- **Devices today** has **Drain with WLC / Drain without WLC** beside Drain (the user, 2 Nov 2026) for a test that places a load
  (Restaurant Case, WLC + Discharge, WLC on Load, Load only, WLC on Phone) or one not named yet: each device since it left the
  charger, over its time with a load on the pad / with none (`drainSplit` `active` / `none`; under 20 min = —).
- **An offline device says so in Devices today** (the user, 17 Nov 2026): no check-in for 15 min (`online` in `device.js`) → red "offline · seen 18m ago" under the serial (`down-note`), the row itself not highlighted (the user: "no need to highlight the full row"); the firmware section's table the same; its **Battery** shows the last reported % in grey (the user, 20 Nov 2026), not —; **sorting by Battery** goes by the %, then by when it was last heard from, so lowest first lists the devices that powered off first (`batterySortKey` in `device.js`, a cell's `data-sort` in `SortTable`; the user, 28 Nov 2026).
- **Devices today: Reached 15 %** (the user, 4 Nov 2026, WLC on Load to reproduce the boot loop: load until 15 %, then WLC off):
  shown only while a "WLC off at ≤ N %" battery rule is set on the lab laptop (`useAutomations().rules`, N = the rule's %), and only in a
  **WLC on Load** cycle (the user, 14 Nov 2026: not in Ads only); each device's first reading at N % or less since it left the charger (`reachAt` in `TodayView.jsx`), else —.
- **Devices today** lists the devices in the lab's bench order (`BENCH_ORDER` in `src/lib/device.js`, the user, 27 Oct 2026:
  00142, 00077, 00226 … 00606, 00790); any other device after them by serial. A heading click still sorts; the third click returns to it.
- **WLC · load placed** drop-down: the devices **different from the rest** (no load while most have one, or a load while
  most don't) are on top, in amber (no "· different" text: it cut off the serials, the user, 27 Oct); then the others in bench order (the user, 27 Oct 2026).
- A tile where **some devices behave differently from the rest** gets a **yellow border** (`warn` on `Stat` / `Metric`, the user,
  27 Oct 2026): On track with plan (a test is set and some drift or don't report), WLC · load placed (devices unlike the
  majority), Ads on screen (an ads test with the app off somewhere, or a minority off).
- **No descriptions in the drop-downs' title rows** (the user, 17 Dec 2026: Devices today, Not fully charged at the start, Taken out of this cycle, iPhones, All devices now — just the title and count; Devices today keeps its search while open, All devices now the state picked from the chips).
- **Taken out of this cycle** is a drop-down (closed by default, like Devices today); its rows are clickable like Devices today: the device alone in the charts above (its own readings).
- Today's charts average the devices per 10 min (each point at the mean time of its readings) and **end on now**: the last
  point is every device's latest check-in (≤ 15 min old) at the newest one's time, in place of the running 10-min bucket
  (`buckets` in `window.js`). The bucket alone sat minutes behind and crept, and the lab read the lines as stuck (the user,
  27 Oct 2026: "lines are still stuck"); checked with a headless debug build — the data was arriving every 30 s.
- **Off charger** with no run timed reads **on charge**, **still full** (≥ 98 %) or **—** (`noStartText`; 6 Nov 2026: devices at 13 % read "still full" while no cycle ran).
- **"Not reporting" = no check-in for 15 min**, not "under 2 readings since the cycle started" (`conform` in `window.js`: a device with
  fewer readings that checked in recently is `waiting`, "Too early to tell", counted as reporting — and so is a discharge under 1 h old that hasn't dropped 3 points yet, not "drifting"; the user, 5 Dec 2026: the tablets sent nothing
  12:36–12:54, and at 13:00 Today said "1 device reporting" and "22 not reporting" while all 23 had checked in minutes before).
- **On track with plan** shows **—** while no test is named (not "0 / 22", which read as every device off track — the user, 27 Oct 2026), and while most devices are
  too early to judge (none on track yet, half or more under 1 h and under 3 points down; the user, 17 Dec 2026: "why is it saying 0 on track"), the reason below it.
- **Reaches 95 % / Reaches 20 %**: the time large, the date small beside it only when it isn't today ("05:18 AM Oct 31"; the user, 30 Oct 2026: the full date wrapped onto two lines),
  time and date never split over two lines (`nowrap`; 3 Nov 2026: "Nov" / "4" broke apart); the 0 % note reads "04:41 AM Nov 4" the same way.
  Under Reaches 20 % the note always gives **0 %** too: "2h 10m from now · 0 % ≈ 21:40", and once past 20 % (value Done)
  "Reaches 0 % ≈ 21:40 · 1h 05m from now" (the user, 2 Nov 2026).
- **Room temp** (the user, 2 Nov 2026: the T7s report only their battery's temperature): an **ESP32-S3 + SHT30**
  (`firmware/room-sensor/`, Arduino, no extra libraries; SDA GPIO 8, SCL GPIO 9; an ESP32-S3-N16R8 DevKit, FQBN in that README)
  reads the room every minute and **sends it over Wi-Fi** (the user, 12 Nov 2026: "best through Wi-Fi" — on the laptop's USB it
  was unplugged for a day unnoticed), `POST /api/room/report`, powered by any USB adapter. **It follows the lab laptop between
  AIO-Office and UniFi - HW Team** (the user, 18 Nov 2026: the laptop had moved to UniFi on its own and nothing arrived for 6 days;
  the two networks can't reach each other): `WIFI_*` and `WIFI2_*` in `secrets.h`, after 3 failed posts in a row (or a network it
  can't join) it switches (`nextNet`), keeping its readings meanwhile; the laptop found by mDNS (`test-team-IdeaPad-3-15ITL6.local`),
  else that network's address (10.32.2.135 / 192.168.201.27). First switch seen 18 Nov 11:47 → 11:50, no gap. **"AIO - Guest"** (spaces around the dash, as the network spells it; first written "AIO-Guest", which joins nothing) added as a third network (`WIFI3_*`, the user, 17 Dec 2026; fallback address 192.168.3.105, the laptop's DHCP address there that day), tried in turn after the other two. **The lab laptop and the three iPhones are on "AIO - Guest" for now** (the user, 17 Dec 2026); the guest network lets them reach each other. The password is only in the gitignored `secrets.h` (and the
  gitignored `build/`). `/api/room` carries `wifi: {lastAt, ip}` (since the server started); the server drops a reading within
  20 s of the previous one, so USB + Wi-Fi at once never doubles. Until 12 Nov it was **plugged into the lab laptop's USB**: it prints
  `ROOM {"sensor","t","rh"}` on both USB-C ports, and `server/roomSerial.mjs` runs `server/room-serial.py` (stdlib Python; finds
  the CH343 / Espressif port, releases DTR / RTS so the board isn't held in reset) and stores each line, restarting the reader
  20 s after an unplug. `/api/room` carries `usb: {port, open, lastLine, error}`; the tile says "not plugged into the lab laptop".
  Wi-Fi stays possible: with `WIFI_PASS` in the gitignored `secrets.h` it also POSTs to `POST /api/room/report`
  `{sensor, readings: [{t, rh, ago}]}` (the laptop is on "UniFi - HW Team" since 2 Nov 2026). `server/room.mjs`
  keeps them in `data/room.jsonl` (gitignored, 120 days); `GET /api/room` → the last 24 h, polled every minute
  (`src/lib/room.js`, tested). Today's **Room temp** tile (shown once a sensor has reported): °C and % RH now, range and average
  since the cycle started; yellow border and red value after 10 min with nothing (`STALE_MIN`). Several sensors = one
  `SENSOR_NAME` each, listed in the tile's drop-down.
  The room is also a **dashed grey line (`--text-secondary`) on Today's Battery temperature chart** (both Average and Every device; legend "Room
  temperature", always first in the tooltip) — the user, 2 Nov 2026, so a hot battery can be told from a warm room.
  **Devices today** has no "Today" sparkline column (removed, the user, 2 Nov 2026) and **no Room temp column** (added, then
  taken out the same day: the same figure on every row). Instead each **test screen** has a **Room temp** tile (`TestDetailView`):
  the room during each bench cycle in view, start to end (a running one to now; `roomStats` over `GET /api/room?from&to&step=600`,
  10-min averages, `fetchRoomRange`), the average of the cycles' averages, low–high and % RH, and per cycle in its drop-down
  (a click picks that cycle) — so a cycle opened days later still shows its room. Shown once any cycle in view has ≥ 3 room
  readings (`ROOM_FROM` = 2 Nov 2026).
  The **Per hour** CSV has **Room temp °C** and **Room humidity %** (each hour's average from those 10-min rows, fetched for the
  exported cycles before the file is made; blank before the sensor) — the user, 2 Nov 2026. Today's chart line covers 24 h only.
- Tile "Battery" (not "Battery now") with one icon: charging (bolt) or discharging (arrow).
- **iPhone on the pad** (the lab, 27 Oct 2026: on some T7s an iPhone goes on the pad instead of the load, and its battery
  gain is noted each hour): the **last card on Today** (`PhoneOnPad.jsx`, any discharge cycle; under the charts until the user moved it, 31 Oct 2026). Pick the T7s that carry
  one (picking one in the drop-down adds it — no Add button, the user, 27 Oct); per hour of the cycle (hour 0 = the bench off the charger) the lab **types the iPhone's battery %** — the MDM reports
  only the T7's — and each cell shows the gain since the last entry and, in grey, the T7's own battery then; per row Gained,
  Per hour, Full at. Shared through our own backend: `GET/POST /api/phone` (`server/phone.mjs`, `data/phone.json`,
  gitignored), each cell merged on its own by `mod` (`mergePhone` in `src/lib/phoneLog.js`, tested), keyed by cycle day ·
  serial · hour; a plain digits-only box (no up / down arrows), saved as soon as it is typed (0.5 s after the last key, or
  Enter / leaving the box); pulled every minute and on tab focus.
  **In a test with a set load time (Restaurant Case, WLC + Discharge: 3 h) only hours 0 – 3 are shown** (`maxHours` = `loadHours`;
  the user, 3 Nov 2026: "remove 4, 5, 6, 7 h"); later readings stay in `data/phone.json`, not shown or counted in Gained.
  Columns (the user, 27 Oct 2026): Start, then **the next hour is there before it comes** ("· next", started 10:00 → 11:00
  to type into on the hour); after hour 1 a T7 gets a new hour only if **its pad had a load during the hour before**
  (`loadIn`: two readings with `padLoad`, or the latest) or something was typed there — otherwise "no load".
  **Start** (the user, 29 Oct 2026: the bench came off the charger at 10:00, the iPhone T7s at 11:30): the median of the
  iPhone T7s' **own** off-charger times, not the bench's; the lab can **edit** it (✎ beside "start", a time box) — shared,
  per cycle day (`starts` in `data/phone.json`, `setPhoneStart` / `phoneStart`), with "use HH:MM (off charger)" to go back.
  Typed readings stay on their hour number, so moving the start moves their clock times.
  **Read from the iPhone itself over Wi-Fi** (the user, 2 Nov 2026: "this device is put on 790 … so its charging value shows
  there"): the lab laptop reads each paired iPhone's battery every 5 min (`server/iphones.mjs` runs `server/iphone-battery.py`
  with pymobiledevice3 in `~/.venv-ios` on the laptop — not an npm dependency; `GET /api/iphones`; readings in
  `data/iphone-readings.json`, stamped with the T7 the phone was on; **kept for good** — the user, 18 Nov 2026: "later we might need how the iPhone charges vs the load" — `GET /api/iphones` gives the last 14 days, or `?from=&to=` (ms) any span). **By USB cable too** (the user, 2 Dec 2026: the phones weren't on the laptop's Wi-Fi): a phone plugged into the lab laptop is read by cable first (`by_cable` in `iphone-battery.py`, usbmuxd starts on plug-in; same pair record), then Wi-Fi; `status.via` = `usb` / `wifi`, the tile says "read 10:55 by cable" and never "on the pad" (the laptop's USB charges the phone, so a cable reading isn't the pad's charging). Which iPhone is on which T7: `data/iphones.json` on the
  laptop (`{ "phones": { "<udid>": { "t7", "name" } } }`, gitignored, read every poll). An hour with nothing typed shows the
  reading within 10 min of it in blue italics (`readingAt` / `phoneHours(…, auto)` in `phoneLog.js`, tested); a typed value wins.
  A T7 whose iPhone was read twice in the cycle joins the card by itself (× still takes it off); under its serial
  "iPhone 77 % ⚡ · 11:42" or red "iPhone not reachable". Setup per phone, once, by cable on the lab laptop: Trust,
  `pymobiledevice3 lockdown pair`, `pymobiledevice3 lockdown wifi-connections on`, then add it to `data/iphones.json`. The
  phone must be on **the laptop's Wi-Fi** (AIO - Guest since 17 Dec 2026; AIO-Office before) with **Private Wi-Fi Address off** for it (a new network gets a new made-up address, and the pairing is tied to the phone's own) and, after a restart, unlocked once with its passcode before it
  answers. **A locked iPhone puts its Wi-Fi to sleep and stops answering** (2 Nov 2026; the user: unlocking each phone now and
  then "isn't the best approach"), so **each phone also sends its own battery**: a Shortcuts *Time of Day* automation per hour
  (Run Immediately; runs while locked) → `GET /api/iphones/report?phone=<key>&pct=<Battery Level>` at
  `http://test-team-IdeaPad-3-15ITL6.local:8090` (the laptop's mDNS name — its IP is DHCP). `<key>` is the phone's `key` in
  `data/iphones.json`, so moving a phone to another T7 changes only that file. Readings sent on the clock hour fill a cycle
  hour at :32 by a straight line between the readings either side (≤ 75 min apart, `est`, shown on hover); the Wi-Fi read
  stays as a fallback. Under the serial: red "iPhone not heard from" only after 75 min of nothing.
  **The iPhone is the load: off the pad, its reading isn't shown** (the user, 2 Nov 2026: "if device removed from load then
  dont show iphone reading"): an hour is filled from the iPhone only when the T7 had a load on its pad (`padLoad`) within
  15 min of it (`padAt` / `onPadAt` in `phoneLog.js`, tested; no T7 readings there = not known, kept); a T7 joins the card
  only from readings taken on the pad; under the serial grey "iPhone off the pad" while its pad has no load. Typed values stay.
  **On the pad = the iPhone charging there**, not just a load on the pad (the user, 13 Nov 2026: the phones hadn't drained, a load went on
  00790 / 00606 / 00485 in their place, and the card filled the hours from the phones lying beside them — "start these readings once the
  iPhone is placed on the pad"): `onPadAt` / `readT7s` (and `PhoneHistory`) also need the reading's charging flag; "iPhone off the pad" too
  when the phone isn't charging. (A Shortcuts report carries no charging flag, so it fills an hour only once that is sent.)
  **Full / off pad** (the user, 4 Nov 2026: replace the empty "next" hour with "the time when the iPhone was removed from charge or
  reached 100"): `iphoneEnd` in `phoneLog.js` (tested) — the first reading at 100 %, or the iPhone stopping charging with the T7's pad
  showing no load around then (a not-charging reading with the pad still loaded is not a removal). A column **Full / off pad**
  ("97 % · 15:48 / off the pad"); hours after a device's end read —; once every iPhone has finished, no hour after the last end
  is shown (no "next"); Gained / Per hour run to the end, Full at = time from the start to 100 % ("3h 30m").
  **Today always shows each iPhone's battery** (the user, 13 Nov 2026: "Today always shows the iPhone charge, so I know how much
  charge is there"): **one iPhones card**, last on Today, **a drop-down closed by default** like Devices today (the user, 24 Nov 2026: "make the
  iPhones a drop-down too"; `IphonesHead` in `IphonesNow.jsx`, the "Add a T7 with an iPhone…" picker stays in its title row) (the user, 13 Nov 2026: the tiles on top, "Add a T7 with an iPhone…" at its
  top right, and the hourly table — headed **On the pad**, with the start — only once an iPhone is on a pad; no empty "No iPhone on a pad"
  card). In a discharge cycle it is `PhoneOnPad.jsx` (using `IphoneTiles` / `IphonesSub` from `IphonesNow.jsx`); otherwise (Charging
  Cycle, no test, the bench's section not ticked) `IphonesNow.jsx` alone, whatever runs,
  one tile per phone: %, ⚡ while charging, read time, on the pad (the phone charging and its T7 loaded; a load on the pad alone may be the lab's load, not the phone) or off it, highlighted after 75 min
  with nothing; **a disconnected phone's tile is highlighted red at once** (the user, 13 Nov 2026: the lab laptop's latest try didn't reach it,
  `.stat.is-down`, "disconnected · last read 09:24", ; the card's subtitle — the description and "N disconnected" — was removed on 17 Dec 2026 at the user's request). Unlike the iPhone on the pad card, the % shows on or off the pad. 13 Nov: the iPhones (70–82 %) were off the pads, a load
  on 00790 / 00606 / 00485 from ~09:05; they go back on once run down to 0 % (held cycle note + device notes).
  Phones (iPhone 13 Pro Max each): **iphone1** `00008110-001854382288401E` on **00790**, **iphone2**
  `00008110-000574683A80401E` on **00606**, **iphone3** `00008110-00142D603E20401E` on **00485**.
  **After the cycle** (the user, 29 Oct 2026: "when the cycle ends does it show the phone data"): a read-only **iPhone on the
  pad** card (`PhoneHistory.jsx`) at the end of each test screen (the cycles in view, bench pick and device focus apply) and
  of the device page: one row per cycle day × T7 with an iPhone — each hour's iPhone %, the gain below, Gained / Per hour /
  Full at; shown only where readings were typed. The cycle day is the run's start day.
