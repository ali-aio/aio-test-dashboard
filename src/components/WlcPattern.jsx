import React, { useMemo, useState } from 'react'
import { createPortal } from 'react-dom'
import { appScheduleJobs, deviceNotes } from '../lib/data.js'
import { getSnapshot, GROUP } from '../lib/fleet.js'
import { onBenchAt, byBenchOrder, online } from '../lib/device.js'
import { loadDecls, saveDecls, newDecl, dayKey, daysBetween } from '../lib/plan.js'
import { randomPattern, parseSheet, sheetSerial, steps as toSteps, patternNote, fmtMin, loadOf, clockText } from '../lib/wlcPattern.js'
import { readSheetFile } from '../lib/xlsx.js'
import { ask } from './ask.js'

// A simulated restaurant day on the WLC pads (the user, 17 Dec 2026, from the lab's sheet
// restaurant_random_log_seed20261019: "add such a step in the dashboard so the user can pick random times for WLC on and
// off"). Draw a random pattern (start, cycle length, total load, each load, gap, "loads only until", seed) or read the
// lab's sheet; preview it; Schedule sends every step to the lab laptop as one pattern (server/appSchedule.mjs), which
// switches WLC on the ticked devices at those times with every browser closed. Optionally records a Market Scenario
// plan entry with the pattern as its note (Auto never renames it) and a note on each device.
const H = 3600e3
const short = sn => sn.replace(/^AT070AABU/, '')
const by0 = () => { try { return localStorage.getItem('declaredBy') || '' } catch (e) { return '' } }
const nextQuarter = () => { const d = new Date(Date.now() + 10 * 60e3); d.setMinutes(Math.ceil(d.getMinutes() / 15) * 15, 0, 0); return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}` }
const toMin = s => { const [h, m] = String(s || '').split(':').map(Number); return Number.isFinite(h) && Number.isFinite(m) ? h * 60 + m : null }
// the start today (also up to an hour ago: a bench already off the charger at 10:00 still gets its pattern, from now on),
// or tomorrow once that time is more than an hour past
const startAt = hhmm => { const m = toMin(hhmm); if (m == null) return null; const d = new Date(); d.setHours(0, 0, 0, 0); let t = d.getTime() + m * 60e3; if (t < Date.now() - H) t += 24 * H; return t }
// a start in the past: loads already over are dropped, one under way starts now (WLC on at once)
const fromNow = (patterns, t0, now) => { const k = Math.max(0, Math.ceil((now + 20e3 - t0) / 60e3)), out = {}
  for (const [sn, list] of Object.entries(patterns)) out[sn] = list.filter(q => q.off > k).map(q => ({ on: Math.max(q.on, k), off: q.off })); return out }
const when = t => new Date(t).toLocaleString([], { weekday: 'short', hour: '2-digit', minute: '2-digit' })
const todaySeed = () => { const d = new Date(); return `${d.getFullYear()}${String(d.getMonth() + 1).padStart(2, '0')}${String(d.getDate()).padStart(2, '0')}` }

function Seg({ value, set, opts, label }) {
  return <span className="seg" role="group" aria-label={label}>{opts.map(([v, l]) =>
    <button key={String(v)} type="button" aria-pressed={value === v} className={value === v ? 'is-on' : ''} onClick={() => set(v)}>{l}</button>)}</span>
}

/** the cycle as a strip: green where WLC is on */
function Strip({ list, lenMin, startMin }) {
  const W = 640, x = m => 6 + m / lenMin * (W - 12), ticks = []
  const step = lenMin > 12 * 60 ? 120 : 60
  for (let m = 0; m <= lenMin; m += step) ticks.push(m)
  return (
    <svg className="wp-strip" viewBox={`0 0 ${W} 46`} role="img" aria-label="WLC on over the cycle">
      <rect x="6" y="4" width={W - 12} height="18" rx="3" fill="var(--wash)" />
      {list.map((q, i) => <rect key={i} x={x(q.on)} y="4" width={Math.max(2, x(q.off) - x(q.on))} height="18" fill="var(--status-good)"><title>{`WLC on ${clockText(startMin + q.on)}–${clockText(startMin + q.off)}`}</title></rect>)}
      {ticks.map(m => <g key={m}><line x1={x(m)} x2={x(m)} y1="24" y2="29" stroke="var(--text-muted)" /><text x={x(m)} y="42" fontSize="10" textAnchor={m === 0 ? 'start' : m >= lenMin ? 'end' : 'middle'} fill="var(--text-muted)">{clockText(startMin + m)}</text></g>)}
    </svg>
  )
}

export default function WlcPattern({ defaultSerials = [], onClose, onDone }) {
  const DEV = getSnapshot()?.DEV || []
  const lab = useMemo(() => DEV.filter(d => onBenchAt(d.serial)).sort((a, b) => byBenchOrder(short(a.serial), short(b.serial))), [DEV])
  const [src, setSrc] = useState(null)          // null = the first screen: pick Random or a lab sheet, each explained
  const [start, setStart] = useState(nextQuarter())
  const [lenH, setLenH] = useState('18')
  const [loadH, setLoadH] = useState('3')
  const [each, setEach] = useState(15)
  const [gap, setGap] = useState('30')
  const [until, setUntil] = useState('21:30')
  const [seed, setSeed] = useState(todaySeed())
  const [same, setSame] = useState(true)
  const [sheet, setSheet] = useState(null)      // { name, ...parseSheet } | { error }
  const [picked, setPicked] = useState(() => new Set(defaultSerials.filter(sn => lab.some(d => d.serial === sn && online(d)))))
  const [record, setRecord] = useState(true)
  const [who, setWho] = useState(by0())
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState(null)

  const t0 = startAt(start), startMin = toMin(start) ?? 0
  const lenMin = src === 'sheet' && sheet?.lenMin ? sheet.lenMin : Math.round((+lenH || 0) * 60)
  // patterns per device
  const { patterns, problem } = useMemo(() => {
    const serials = [...picked].sort((a, b) => byBenchOrder(short(a), short(b)))
    if (!serials.length) return { patterns: {}, problem: 'Tick at least one device.' }
    if (src === 'sheet') {
      if (!sheet || sheet.error) return { patterns: {}, problem: sheet?.error || 'Choose the lab\'s sheet (.xlsx or .csv).' }
      const first = sheet.patterns[sheet.serials[0]]
      const out = {}
      for (const sn of serials) { const own = Object.entries(sheet.patterns).find(([k]) => sheetSerial(k) === sn); out[sn] = own ? own[1] : sheet.same ? first : null }
      const missing = serials.filter(sn => !out[sn])
      if (missing.length) return { patterns: {}, problem: `The sheet has no times for ${missing.map(short).join(', ')} (its devices have different patterns). Untick them.` }
      return { patterns: out }
    }
    let untilMin = toMin(until) == null ? lenMin : (toMin(until) - startMin + 1440) % 1440 || 1440
    untilMin = Math.min(untilMin, lenMin)
    const opts = { untilMin, loadMin: Math.round((+loadH || 0) * 60), each, gapMin: +gap || 0 }
    const out = {}
    for (const sn of serials) { const p = randomPattern({ ...opts, seed: same ? seed : `${seed}-${sn}` }); if (!p) return { patterns: {}, problem: 'That much load with those gaps doesn\'t fit before "Loads only until". Shorten the load or the gaps, or move the time.' }; out[sn] = p }
    return { patterns: out }
  }, [picked, src, sheet, until, startMin, lenMin, loadH, each, gap, seed, same])

  const keys = Object.keys(patterns), first = patterns[keys[0]] || []
  const allSame = keys.every(k => JSON.stringify(patterns[k]) === JSON.stringify(first))
  const late = t0 && t0 < Date.now()
  const jobSteps = useMemo(() => (t0 && keys.length ? toSteps(late ? fromNow(patterns, t0, Date.now()) : patterns, t0) : []), [patterns, t0, late])
  const switches = jobSteps.length
  const ready = !problem && t0 && lenMin >= 15 && keys.length && switches > 0 && !busy && (!record || who.trim())
  const source = src === 'sheet' ? `the lab's sheet ${sheet?.name || ''}`.trim() : `random, seed ${seed}${same ? '' : ' per device'}`

  const pickSheet = async e => {
    const f = e.target.files?.[0]; if (!f) return
    try {
      const p = parseSheet(await readSheetFile(f))
      if (p.error) return setSheet({ name: f.name, error: p.error })
      const full = p.serials.map(sheetSerial), known = full.filter(sn => lab.some(d => d.serial === sn))
      setSheet({ name: f.name, ...p, unknown: full.filter(sn => !known.includes(sn)) })
      setPicked(new Set(known))
      if (p.startMin != null) setStart(clockText(p.startMin))
    } catch (x) { setSheet({ name: f.name, error: `Couldn't read it: ${x.message}` }) }
    e.target.value = ''
  }

  const go = async () => {
    if (!ready) return
    const end = t0 + lenMin * 60e3
    const summary = `Switch WLC on and off ${switches} times on ${keys.length} device${keys.length === 1 ? '' : 's'} (${source}), from ${when(jobSteps[0].at)} to ${when(jobSteps[jobSteps.length - 1].at)}; the cycle ends ${when(end)}.`
      + (record ? ' A Market Scenario plan entry and a note on each device are written too.' : '') + ' It runs on the lab laptop.'
    if (!await ask(summary)) return
    setBusy(true); setErr(null)
    try { localStorage.setItem('declaredBy', who.trim()) } catch (e) {}
    const note = patternNote({ source, patterns, startMin, lenMin, by: who.trim() })
    try {
      const r = await appScheduleJobs({ pattern: { name: src === 'sheet' ? `Sheet pattern (${sheet.name.replace(/\.(xlsx|csv)$/i, '')})` : `Random pattern · seed ${seed}`, endAt: end, note }, steps: jobSteps, by: who.trim() })
      if (!r.ok) throw new Error(r.error || `HTTP ${r.http}`)
      if (record) {
        const decls = loadDecls(GROUP), from = dayKey(t0), endKey = dayKey(end)
        const hhmm = t => { const d = new Date(t); return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}` }
        saveDecls(GROUP, [...decls, newDecl(decls, { testType: 'market', from, to: from, startTime: hhmm(t0), endTime: hhmm(end), spanDays: daysBetween(from, endKey),
          fromLast: false, repeat: 'none', group: { kind: 'serials', serials: keys }, by: who.trim(), note, keepTest: true, wlcPattern: r.id })])
        const text = `Market Scenario from ${when(t0)} to ${when(end)}: WLC switched by a pattern (${source}). WLC on ${allSame ? '' : 'for this device '}at the times in the cycle's note.`
        await Promise.all(keys.map(sn => deviceNotes(sn, { text: allSame ? text : `${text} This device: ${patterns[sn].map(q => `${clockText(startMin + q.on)}–${clockText(startMin + q.off)}`).join(', ')}.`, by: who.trim() }).catch(() => null)))
      }
      onDone?.(r); onClose()
    } catch (x) { setErr(x.message) } finally { setBusy(false) }
  }

  // first screen (the user, 17 Dec 2026: "on click show what it means so the user won't be confused, and the user clicks
  // to start"): the two ways, each in plain words with its own button; the settings come after the click
  const head = (
    <div className="card-head">
      <div><h2>WLC pattern</h2><div className="card-sub">A simulated restaurant day: WLC switched on and off at set times · runs on the lab laptop</div></div>
      <button className="rp-x" aria-label="Close" style={{ marginLeft: 'auto' }} disabled={busy} onClick={onClose}>×</button>
    </div>)
  if (!src) return createPortal(
    <div className="modal-backdrop" onMouseDown={e => { if (e.target === e.currentTarget) onClose() }}>
      <div className="card modal export-dialog wp-dialog" role="dialog" aria-modal="true" aria-label="WLC pattern">
        {head}
        <div className="card-body">
          <p className="wp-lede">The lab laptop turns WLC <b>on</b> (the load on the pad gets charged) and <b>off</b> (it doesn't) at set times
            over the cycle, like customers putting a phone on the pad and taking it off in a restaurant. Where should the times come from?</p>
          <div className="wp-choose">
            <div className="wp-choice">
              <h3>🎲 Random times</h3>
              <p>The dashboard picks the times for you. You say how long the cycle is, how much load in all (e.g. 3 h, like a Restaurant
                Case), how long each load lasts and the last time a load may go on.</p>
              <p className="secondary">Use it for a new simulated day. Note the seed: the same seed gives the same times again.</p>
              <button type="button" className="btn btn-primary" onClick={() => setSrc('random')}>Use random times</button>
            </div>
            <div className="wp-choice">
              <h3>📄 A lab sheet</h3>
              <p>The times come from a sheet the lab already made (.xlsx or .csv): one row per device every 15 min, with <b>Serial No</b>,
                <b> Clock Time</b> and <b>Load Type</b>. A row with a load ("5W WLC Tester") is WLC on for that 15 min; "No Load" is WLC off.</p>
              <p className="secondary">Use it when the times are planned in a file, e.g. restaurant_random_log_seed20261019.xlsx, or to repeat a past run exactly.</p>
              <label className="btn btn-primary">Choose the sheet…<input type="file" accept=".xlsx,.csv" hidden onChange={e => { setSrc('sheet'); pickSheet(e) }} /></label>
            </div>
          </div>
        </div>
        <div className="card-body export-foot"><span /><button className="btn" onClick={onClose}>Cancel</button></div>
      </div>
    </div>,
    document.body,
  )

  const tick = sn => { const n = new Set(picked); n.has(sn) ? n.delete(sn) : n.add(sn); setPicked(n) }
  return createPortal(
    <div className="modal-backdrop" onMouseDown={e => { if (e.target === e.currentTarget && !busy) onClose() }}>
      <div className="card modal export-dialog wp-dialog" role="dialog" aria-modal="true" aria-label="WLC pattern">
        {head}
        <div className="card-body export-body">
          <section>
            <div className="wp-from">Times from: <b>{src === 'sheet' ? '📄 a lab sheet' : '🎲 random times'}</b>
              <button type="button" className="link-btn" disabled={busy} onClick={() => { setSrc(null); setSheet(null) }}>Change</button>
              <span className="secondary">{src === 'sheet' ? 'WLC on for each 15 min the sheet has a load, off otherwise.' : 'The dashboard picks when WLC goes on and off, within the limits below.'}</span></div>
            {src === 'sheet' && <div className="wp-sheet">
              <label className="btn btn-sm">{sheet ? 'Choose another…' : 'Choose the sheet…'}<input type="file" accept=".xlsx,.csv" onChange={pickSheet} hidden /></label>
              {sheet && (sheet.error ? <span className="wp-bad">{sheet.name}: {sheet.error}</span>
                : <span>{sheet.name}: {sheet.serials.length} devices, {sheet.slotMin}-min rows, {clockText(sheet.startMin)} → {clockText(sheet.startMin + sheet.lenMin)}, {sheet.same ? 'the same times for all' : 'each device its own times'}
                  {sheet.unknown?.length > 0 && <span className="wp-bad"> · not lab devices, left out: {sheet.unknown.map(short).join(', ')}</span>}</span>)}
              <div className="help">Reads the Serial, Clock Time and Load Type columns: a row with a load (anything but "No Load") is WLC on for that row's slot.</div>
            </div>}
          </section>

          <section className="wp-grid">
            <label>Start<input className="input" type="time" value={start} onChange={e => setStart(e.target.value)} />
              <span className="help">{t0 ? when(t0) : '—'}{late && <b style={{ color: 'var(--status-warning)' }}> · already started: loads before now are skipped, one under way starts now</b>}</span></label>
            {src === 'random' && <>
              <label>Cycle length<span className="wp-in"><input className="input" inputMode="decimal" value={lenH} onChange={e => setLenH(e.target.value.replace(/[^\d.]/g, ''))} /> h</span>
                <span className="help">ends {t0 && lenMin ? when(t0 + lenMin * 60e3) : '—'}</span></label>
              <label>Total load time<span className="wp-in"><input className="input" inputMode="decimal" value={loadH} onChange={e => setLoadH(e.target.value.replace(/[^\d.]/g, ''))} /> h</span>
                <span className="help">a Restaurant Case has 3 h</span></label>
              <label>Gap between loads<span className="wp-in">at least <input className="input" inputMode="numeric" value={gap} onChange={e => setGap(e.target.value.replace(/\D/g, ''))} /> min</span></label>
              <label>Loads only until<input className="input" type="time" value={until} onChange={e => setUntil(e.target.value)} />
                <span className="help">no load after this</span></label>
              <label>Seed<span className="wp-in"><input className="input" value={seed} onChange={e => setSeed(e.target.value.slice(0, 24))} style={{ width: 110 }} />
                <button type="button" className="btn btn-sm" onClick={() => setSeed(String(Math.floor(Math.random() * 1e8)))}>Shuffle</button></span>
                <span className="help">the same seed gives the same times</span></label>
            </>}
          </section>
          {src === 'random' && <section className="wp-row">
            <span>Each load</span><Seg label="Each load" value={each} set={setEach} opts={[[15, '15 min'], [30, '30 min'], [60, '1 h'], ['mix', 'Mixed 15–45 min']]} />
            <span>Devices</span><Seg label="Same for every device" value={same} set={setSame} opts={[[true, 'Same times on all'], [false, 'Each its own']]} />
          </section>}

          <section>
            <div className="export-h">Devices <span className="secondary">· {picked.size} ticked</span>
              <span style={{ marginLeft: 'auto', display: 'flex', gap: 6 }}>
                <button type="button" className="btn btn-sm" onClick={() => setPicked(new Set(lab.filter(d => online(d)).map(d => d.serial)))}>All reporting</button>
                <button type="button" className="btn btn-sm" onClick={() => setPicked(new Set())}>None</button></span></div>
            <div className="dev-pick"><div className="dev-pick-list">
              {lab.map(d => <label key={d.serial} className="dev-pick-item" title={online(d) ? undefined : 'not reporting now'}>
                <input type="checkbox" checked={picked.has(d.serial)} onChange={() => tick(d.serial)} />
                <span className={online(d) ? '' : 'secondary'}>{short(d.serial)}{online(d) ? '' : ' · offline'}</span></label>)}
            </div></div>
          </section>

          <section>
            <div className="export-h">Preview {!problem && <span className="secondary">· {allSame ? `${first.length} loads, ${fmtMin(loadOf(first))} in all` : `${keys.length} patterns`} · {switches} switches{late ? ' from now' : ''}</span>}</div>
            {problem ? <div className="wp-bad">{problem}</div> : allSame ? <>
              <Strip list={first} lenMin={lenMin} startMin={startMin} />
              <div className="wp-times">{first.map((q, i) => <span key={i}><b>{clockText(startMin + q.on)}</b>–{clockText(startMin + q.off)}</span>)}</div>
            </> : keys.map(sn => <div key={sn} className="wp-dev"><span>{short(sn)}</span><Strip list={patterns[sn]} lenMin={lenMin} startMin={startMin} /></div>)}
          </section>

          <section>
            <label className="wp-check"><input type="checkbox" checked={record} onChange={e => setRecord(e.target.checked)} />
              <span>Add a <b>Market Scenario</b> plan entry with this pattern as its note, and a note on each device</span></label>
            <div className="help">So the cycle is named before it starts (Auto won't call it a Restaurant Case) and stays out of Restaurant Case's averages.</div>
            {record && <label className="wp-in" style={{ marginTop: 6 }}>Your name <input className="input" value={who} onChange={e => setWho(e.target.value.slice(0, 60))} style={{ width: 160 }} /></label>}
          </section>
        </div>
        <div className="card-body export-foot">
          <span className="secondary" style={{ fontSize: 12.5 }}>{err ? <span className="wp-bad">Couldn't set it: {err}</span>
            : problem || !t0 ? '' : `${switches} switches on ${keys.length} devices, ${jobSteps[0] ? when(jobSteps[0].at) : '—'} → ${when(t0 + lenMin * 60e3)}`}</span>
          <span style={{ display: 'flex', gap: 8 }}>
            <button className="btn" disabled={busy} onClick={onClose}>Cancel</button>
            <button className="btn btn-primary" disabled={!ready} onClick={go}>{busy ? 'Setting…' : `Schedule ${switches || ''} switches`}</button>
          </span>
        </div>
      </div>
    </div>,
    document.body,
  )
}

/** The chip for a running pattern in the WLC card's header: next step, steps left, × cancels the rest and turns WLC off. */
export function patternState(pt, jobs, now = Date.now()) {
  const mine = jobs.filter(j => j.pattern?.id === pt.id).sort((a, b) => a.at - b.at)
  const next = mine[0] || null
  const ons = mine.filter(j => j.action === 'wlc_on').length
  return { left: mine.length, next, onsLeft: ons, running: mine.length > 0, started: now >= pt.startAt }
}
