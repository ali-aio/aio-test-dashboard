// Open / close Nugget on a schedule (the user, 3 Nov 2026: Today's Ads on screen card — "when: now, or at a time", and
// "keep this continuously, as tomorrow the cycle starts again"). Runs on the server, so it fires with every browser
// closed. A job is { id, action: open|close|wlc_on|wlc_off, at (ms, the next run), daily, durationMin?, serials, by, last }; with
// durationMin it adds a one-off opposite job that long after it ran (`endOf` = its id); a daily job moves on
// 24 h after each run, a one-off one is dropped once run. State in data/app-schedule.json (gitignored), so a restart
// keeps it; every command goes to data/commands.jsonl through `send` (by "schedule · <who>").
import fs from 'node:fs';
import path from 'node:path';

const DAY = 24 * 3600e3;
const OPPOSITE = { open: 'close', close: 'open', wlc_on: 'wlc_off', wlc_off: 'wlc_on' };

export function createAppSchedule(root, { send, keep, log = () => {} }) {
  const file = path.join(root, 'data', 'app-schedule.json');
  // patterns: { id: { id, name, by, made, startAt, endAt, steps, done, last, failed, endedAt, cancelledAt } } — a WLC
  // on / off pattern (Today → WLC → Random pattern, the user, 17 Dec 2026) is many one-off jobs with the same `pattern`
  let jobs = [], patterns = {};
  try { const j = JSON.parse(fs.readFileSync(file, 'utf8')); jobs = j.jobs || []; patterns = j.patterns || {}; } catch (e) {}
  const DROP_AFTER = 2 * DAY; // a finished pattern stays listed (its chip) for 2 days
  let busy = false;
  const save = () => { try { for (const [k, pt] of Object.entries(patterns)) if ((pt.endedAt || pt.cancelledAt) && Date.now() - (pt.endedAt || pt.cancelledAt) > DROP_AFTER) delete patterns[k];
    fs.writeFileSync(file + '.tmp', JSON.stringify({ jobs, patterns })); fs.renameSync(file + '.tmp', file); } catch (e) { log(e.message); } };
  const run = async () => {
    if (busy) return;
    // the earliest due first (a pattern adds many jobs; an off and an on at one moment keep their order)
    const due = jobs.filter(j => Date.now() >= j.at).sort((a, b) => a.at - b.at || (a.seq || 0) - (b.seq || 0))[0];
    if (!due) return;
    busy = true;
    try {
      const serials = due.serials.filter(sn => keep({ serial_number: sn }));
      let ok = 0; const failed = [];
      // three at a time, like the buttons
      const queue = [...serials];
      await Promise.all([0, 1, 2].map(async () => {
        while (queue.length) {
          const sn = queue.shift();
          try {
            const { status, out } = await send(sn, due.action, `schedule · ${due.by || ''}`.trim());
            if (status >= 200 && status < 300 && out?.status !== 'failed' && out?.status !== 'expired') ok++;
            else failed.push(`${sn}: ${out?.error || out?.output || status}`);
          } catch (e) { failed.push(`${sn}: ${e.message}`); }
        }
      }));
      due.last = { at: Date.now(), ok, total: serials.length, failed };
      // "for 3 h": the opposite on the same devices once the time is up (the user, 5 Nov 2026: "start at 10 for 3 hours, then off")
      if (due.durationMin > 0) jobs.push({ id: `${due.id}-end-${Date.now().toString(36)}`, action: OPPOSITE[due.action], at: Date.now() + due.durationMin * 60e3,
        daily: false, serials: due.serials, by: due.by, made: Date.now(), last: null, endOf: due.id, startedAt: Date.now() });
      // a daily job: the same time the next day (skipping any days missed while the laptop was off)
      if (due.daily) { while (due.at <= Date.now()) due.at += DAY; }
      else jobs = jobs.filter(j => j !== due);
      // a pattern keeps a record of each step that ran, shown on its chip (server: data/app-schedule.json `patterns`)
      if (due.pattern && patterns[due.pattern.id]) { const pt = patterns[due.pattern.id]; pt.done = (pt.done || 0) + 1; pt.last = { at: Date.now(), action: due.action, ok, total: serials.length, failed };
        if (failed.length) pt.failed = [...(pt.failed || []), ...failed.map(f => `${new Date().toTimeString().slice(0, 5)} ${due.action === 'wlc_on' ? 'on' : 'off'} · ${f}`)].slice(-40);
        if (!jobs.some(j => j.pattern?.id === due.pattern.id)) pt.endedAt = Date.now(); }
      save();
      log(`${due.action} on ${ok}/${serials.length}${failed.length ? ` (${failed.length} failed)` : ''}${due.daily ? ' · daily' : ''}`);
    } finally { busy = false; }
  };
  setInterval(() => { run().catch(e => { busy = false; log(e.message); }); }, 15e3).unref();
  return {
    get: () => ({ jobs, patterns: Object.values(patterns) }),
    // a whole pattern at once: steps [{ action, at, serials }] → one-off jobs tagged with it
    addPattern: ({ name, by, steps, endAt, note }) => {
      const id = `P-${Date.now().toString(36)}${Math.random().toString(36).slice(2, 5)}`;
      steps.forEach((st, i) => jobs.push({ id: `${id}-${i}`, action: st.action, at: st.at, daily: false, serials: st.serials, by, made: Date.now(), last: null, durationMin: null, seq: i, pattern: { id, i } }));
      const all = new Set(steps.flatMap(st => st.serials));
      patterns[id] = { id, name, by, note: note || null, made: Date.now(), startAt: steps[0].at, endAt: endAt || steps[steps.length - 1].at, steps: steps.length, devices: [...all], done: 0, last: null, failed: [] };
      save(); return { jobs, patterns: Object.values(patterns), id };
    },
    // cancel the rest of a pattern; `then` (wlc_off / wlc_on) is sent to its devices now, so none is left mid-load
    removePattern: (id, then = null) => {
      const pt = patterns[id];
      jobs = jobs.filter(j => j.pattern?.id !== id);
      if (pt) { pt.cancelledAt = Date.now(); if (then && pt.devices?.length) jobs.push({ id: `${id}-cancel`, action: then, at: Date.now(), daily: false, serials: pt.devices, by: pt.by, made: Date.now(), last: null, durationMin: null }); }
      save(); return { jobs, patterns: Object.values(patterns) };
    },
    add: ({ action, at, daily, serials, by, durationMin = null }) => {
      const job = { id: `S-${Date.now().toString(36)}${Math.random().toString(36).slice(2, 5)}`, action, at, daily: !!daily, serials, by, made: Date.now(), last: null, durationMin };
      jobs.push(job); save(); return { jobs, patterns: Object.values(patterns) };
    },
    // removing a job also drops the end it has waiting (removing only the end leaves the devices as they are)
    remove: (id) => { jobs = jobs.filter(j => j.id !== id && j.endOf !== id); save(); return { jobs, patterns: Object.values(patterns) }; },
  };
}
