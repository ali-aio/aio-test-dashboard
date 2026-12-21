import React, { useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react'
import { subscribePlan, getPlanSync } from '../lib/planSync.js'
import { SortTable } from '../components/SortTable.jsx'
import {
  TEST_TYPES, testType, ttSlot, loadDecls, saveDecls, loadRota, saveRota, newDecl,
  resolveDay, STATUS, groupSerials, takenOutOf, takenOutText, monthGrid, dayKey, todayKey, timeOn, windowOn, cyclesOn, carriedInto, nextCycleTimes, overlapsOn, addDays, daysBetween, WEEKDAYS, monthLabel, dayLabel, EARLY_START_H,
} from '../lib/plan.js'
import { GROUP } from '../lib/fleet.js'
import { splitText, benchCycles } from '../lib/splitCycles.js'
import { FIELD_TEST_TYPES } from '../lib/testtypes.js'
import PlanSource from '../components/PlanSource.jsx'
import { FwTestsLog } from '../components/FwTests.jsx'
import { mdmCyclesFor } from '../lib/mdmTrack.js'
import { TEMP_LIMIT } from '../lib/profile.js'
import { fmtDur, rt } from '../lib/cycles.js'
import { hm, day } from '../lib/format.js'
import { LAB_VENUE } from '../lib/device.js'

const CHARGE = 'Charging Cycle'

// This screen IS the test-type column. Declare a date window, a device group and a test
// type, and every MDM row inside that window is stamped with it. See src/lib/plan.js for
// the resolution order (declaration > weekly rota > inferred > unclassified).
export default function CyclePlanView({ fleet, cycles = [], onOpenCycle }) {
  const { DEV, allCycles } = fleet
  const [decls, setDecls] = useState(() => loadDecls(GROUP))
  const [rota, setRota] = useState(() => loadRota(GROUP))
  // re-read when the shared plan changes (another device saved, or the first pull landed)
  const planSync = useSyncExternalStore(subscribePlan, getPlanSync, getPlanSync)
  useEffect(() => { setDecls(loadDecls(GROUP)); setRota(loadRota(GROUP)) }, [planSync.v])
  // the bench cycle (what ran) behind a planned one: same test, started in its window or up to
  // EARLY_START_H before it — what "View cycle" opens
  const benches = useMemo(() => benchCycles(cycles), [cycles])
  // "Show charging cycles" (the user, 19 Nov 2026: so nobody wonders what a day was about): one tick box
  // shared by the calendar and All cycles; each bench charge shows on the day it started
  const [withCharge, setWithCharge] = useState(false)
  const chargesOn = useMemo(() => {
    const m = new Map()
    for (const b of benches) if (b.testType === CHARGE) { const k = dayKey(b.start); if (!m.has(k)) m.set(k, []); m.get(k).push(b) }
    return m
  }, [benches])
  const ranIn = c => { const name = testType(c.decl.testType)?.name
    return benches.filter(b => b.testType === name && b.start >= c.startMs - EARLY_START_H * 3600e3 && b.start <= c.endMs).pop() || null }
  const viewBtn = c => { const b = onOpenCycle && ranIn(c)
    return b ? <button className="btn btn-sm" onClick={() => onOpenCycle(b.testType, b.key)} title="Open this cycle: charts, tiles and every device's run">View cycle</button> : null }
  const now = new Date()
  const [ym, setYm] = useState({ y: now.getFullYear(), m: now.getMonth() })
  const [sel, setSel] = useState(todayKey())
  // the calendar icon: a native date picker, so any month or day is one pick away
  const jumpRef = useRef(null)
  const jumpTo = (key) => { if (!/^\d{4}-\d{2}-\d{2}$/.test(key)) return; const [y, m] = key.split('-').map(Number); setYm({ y, m: m - 1 }); setSel(key); setForm(null) }
  const openJump = () => { const el = jumpRef.current; if (!el) return; try { el.showPicker() } catch (e) { el.focus(); el.click() } }
  const [form, setForm] = useState(null)

  // a run belongs to the day it started, even when it finishes after midnight
  const ranOn = key => allCycles.filter(c => dayKey(c.start) === key).length
  // A day's amount: the MDM's recorded counter across its runs when every run is covered,
  // else the run count (src/lib/splitCycles.js). The run count above only decides
  // Confirmed / Inferred.
  const serialOf = useMemo(() => { const m = new Map(); for (const d of DEV) for (const c of d.cycles) m.set(c, d.serial); return m }, [DEV, allCycles])
  const amountOn = key => splitText(allCycles.filter(c => dayKey(c.start) === key)
    // keep the start: devices that started together are one cycle (splitCycles.js)
    .map(c => ({ start: c.start, mdmCycles: mdmCyclesFor(fleet.readings, serialOf.get(c), c.start, c.end) })))
  const resolve = key => {
    const r = resolveDay(key, { decls, rota, ran: ranOn(key), devices: DEV.length })
    const src = r.decl || r.rota || null
    return { ...r, tt: testType(r.testType), src, serials: groupSerials(src && src.group, DEV),
      ...windowOn(key, src) }
  }
  const cells = monthGrid(ym.y, ym.m).map(c => ({ ...c, r: resolve(c.key) }))
  const S = resolve(sel)
  const selRan = allCycles.filter(c => dayKey(c.start) === sel)
  const inMonth = cells.filter(c => c.inMonth)
  const counts = inMonth.reduce((a, c) => { a[c.r.status] = (a[c.r.status] || 0) + 1; return a }, {})

  const commit = next => { saveDecls(GROUP, next); setDecls(loadDecls(GROUP)) }
  const openForm = (id, day = sel) => {
    const d = id && decls.find(x => x.id === id)
    let by = ''; try { by = localStorage.getItem('declaredBy') || '' } catch (e) {}
    if (d) {
      // stored shape -> form: end date from the cycle's real window; a plan covering several
      // days without "weekly" is the old From/To range, i.e. "every day until"
      const w = windowOn(d.from, d)
      setForm({ ...d, ...(d.auto ? { by } : null), endDate: dayKey(w.endMs - 1), repeat: d.repeat === 'weekly' ? 'weekly' : (d.to > d.from ? 'daily' : 'none') })
    } else {
      const t = nextCycleTimes(decls, day)
      setForm({ testType: (TEST_TYPES.find(t => t.frequent) || TEST_TYPES[0]).id, from: day, to: day, group: { kind: 'all' }, ...t, endDate: t.endTime <= t.startTime ? addDays(day, 1) : day, repeat: 'none', by })
    }
  }

  return (
    <div className="view-stack">

      {!decls.length && !Object.keys(rota).length && (
        <div className="banner banner-warn">
          <span aria-hidden="true">◆</span>
          <div><strong>No test types are set up yet, so no cycle has a test type yet.</strong>
            <div>The MDM never says which test a run was — this screen does. Pick a day on the calendar
              and set which test ran on it.</div></div>
        </div>
      )}

      <div className="cols-plan">
        <div className="card">
          <div className="card-head">
            <b>{monthLabel(ym.y, ym.m)}</b>
            <div className="plan-legend">
              <span><i className="declared" />Planned</span><span><i className="confirmed" />Planned &amp; ran</span>
              <span><i className="inferred" />Ran, no test set</span><span><i className="unclassified" />No test, no cycle</span>
              <label style={{ display: 'flex', alignItems: 'center', gap: 5, cursor: 'pointer', color: 'var(--text-secondary)' }}
                title="Also show each charge (the daily recharge) on the day it started">
                <input type="checkbox" checked={withCharge} onChange={e => setWithCharge(e.target.checked)} />⚡ Charging cycles</label>
            </div>
            <div className="plan-nav">
              <button aria-label="Previous month" onClick={() => { const d = new Date(ym.y, ym.m - 1, 1); setYm({ y: d.getFullYear(), m: d.getMonth() }) }}>‹</button>
              <button onClick={() => { const d = new Date(); setYm({ y: d.getFullYear(), m: d.getMonth() }); setSel(todayKey()); setForm(null) }}>Today</button>
              <button aria-label="Next month" onClick={() => { const d = new Date(ym.y, ym.m + 1, 1); setYm({ y: d.getFullYear(), m: d.getMonth() }) }}>›</button>
              <span style={{ position: 'relative', display: 'inline-flex' }}>
                <button aria-label="Go to a date" title="Go to a month or date" onClick={openJump}>
                  <svg viewBox="0 0 16 16" width="15" height="15" aria-hidden="true" style={{ verticalAlign: '-3px' }}>
                    <rect x="1.5" y="2.5" width="13" height="12" rx="2" fill="none" stroke="currentColor" strokeWidth="1.4" />
                    <path d="M1.5 6.5h13M5 1v3M11 1v3" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" />
                    <rect x="4" y="9" width="2.5" height="2.5" rx=".5" fill="currentColor" />
                  </svg>
                </button>
                <input ref={jumpRef} type="date" value={sel} onChange={e => jumpTo(e.target.value)} tabIndex={-1} aria-hidden="true"
                  style={{ position: 'absolute', inset: 0, opacity: 0, pointerEvents: 'none', width: '100%' }} />
              </span>
            </div>
          </div>
          <div className="card-body">
            <div className="plan-dow">{WEEKDAYS.map(d => <span key={d}>{d.toUpperCase()}</span>)}</div>
            <div className="plan-grid">
              {cells.map(c => {
                const r = c.r, future = c.key >= todayKey(), carried = carriedInto(decls, c.key)
                const charges = withCharge && c.inMonth ? chargesOn.get(c.key) || [] : []
                return (
                  <button key={c.key} className={`plan-day ${c.inMonth ? '' : 'out'} ${c.isToday ? 'today' : ''} ${c.key === sel ? 'sel' : ''}`}
                    title={`${dayLabel(c.key)} · ${STATUS[r.status].label}`}
                    // One rule: a click selects the day and drops any half-filled form. Only an
                    // empty day from today on (the "+ set test" cells) goes straight to the form.
                    onClick={() => {
                      setSel(c.key)
                      if (!r.tt && !carried.length && future && c.inMonth) openForm(null, c.key)
                      else setForm(null)
                    }}>
                    <span className="dnum">{c.dayNum}{c.isToday ? <span className="tdy">TODAY</span> : null}</span>
                    {r.tt ? (r.cycles?.length > 1
                      // several cycles: a badge for each, names in start order
                      ? <><span className="chips">{r.cycles.map(x => <Chip key={x.decl.id} r={{ tt: testType(x.decl.testType), status: r.status }} />)}</span>
                          <span className="tname">{r.cycles.map(x => testType(x.decl.testType)?.name).join(' · ')}</span>
                          <span className="tdev">{r.cycles.length} cycles</span></>
                      : <><Chip r={r} /><span className="tname">{r.tt.name}</span><span className="tdev">{r.serials.length} devices</span></>)
                      : r.status === 'inferred' ? <><Chip r={r} /><span className="tname">No test set</span><span className="tdev">{amountOn(c.key)}</span></>
                      : c.inMonth && !carried.length && !charges.length ? <span className="declare">{future ? '+ set test' : 'no cycle'}</span> : null}
                    {charges.map(b => <span key={b.key} className="charge-line"
                      title={`Charging Cycle from ${hm(b.start)} · ${new Set(b.list.map(x => x.serial)).size} devices`}>⚡ {hm(b.start)} · {new Set(b.list.map(x => x.serial)).size}</span>)}
                    {carried.length > 0 && c.inMonth && <span className="carry">↪ {testType(carried[0].decl.testType)?.code} until {hm(carried[0].endMs)}{!r.tt && future ? ' · + next cycle' : ''}</span>}
                    {c.inMonth && overlapsOn(decls, c.key, DEV).length > 0 && <span className="overlap-flag" title="Two cycles overlap on this day — open it to see">⚠ cycles overlap</span>}
                  </button>
                )
              })}
            </div>
          </div>
        </div>

        <div className="view-stack">
          <MonthSummary ym={ym} counts={counts} inMonth={inMonth} />

          {form && <DeclForm form={form} setForm={setForm} DEV={DEV} decls={decls}
            onCancel={() => setForm(null)}
            onSave={next => {
              try { localStorage.setItem('declaredBy', next.by || '') } catch (e) {}
              const existing = decls.find(d => d.id === form.id)
              // a person's edit makes an Auto entry theirs: Auto never changes it again
              const updated = existing ? decls.map(d => d.id === form.id ? { ...d, ...next, auto: undefined } : d) : [...decls, newDecl(decls, { ...next, auto: undefined })]
              commit(updated)
              const [y, m] = next.from.split('-').map(Number)
              setYm({ y, m: m - 1 }); setSel(next.from); setForm(null)
            }} />}

          {!form && <div className="card">
            <div className="card-head"><h2>{dayLabel(sel)}</h2>
              <span className={`pill ${{ declared: 'pill-run', confirmed: 'pill-ok', inferred: 'pill-warn', unclassified: '', none: '' }[S.status]}`}>{STATUS[S.status].label}</span></div>
            <div className="card-body">
              {(() => {
                const own = cyclesOn(decls, sel), carried = carriedInto(decls, sel)
                const fmtW = c => `${hm(c.startMs)} → ${hm(c.endMs)}${c.overnight ? ' next day' : ''}`
                const clashes = overlapsOn(decls, sel, DEV)
                const nameOf = x => testType(x.decl.testType)?.name
                const label = x => x.key !== sel ? `${nameOf(x)} (from ${dayLabel(x.key).split(',')[0]})` : `${nameOf(x)} (cycle ${own.findIndex(o => o.decl.id === x.decl.id) + 1})`
                return <>
                  {clashes.map((o, i) => (
                    <div className="overlap-warn" key={'o' + i} role="alert">
                      <b>⚠ {label(o.a)} and {label(o.b)} overlap</b> {hm(o.from)}–{hm(o.to)}{dayKey(o.to) !== dayKey(o.from) ? ' next day' : ''} on {o.shared} shared device{o.shared === 1 ? '' : 's'}.
                      <div>A cycle starting in that time counts as <b>{nameOf(o.winner)}</b> (set most recently). Edit one of them so their times don't overlap, or untick the shared devices.</div>
                    </div>
                  ))}
                  {carried.map(c => (
                    <div className="cyc-row carried" key={'c' + c.decl.id}>
                      <span className="secondary" style={{ fontSize: 12 }}>From {dayLabel(c.key).split(',')[0]} ↪</span>
                      <span><Chip r={{ tt: testType(c.decl.testType), status: 'declared' }} /> {testType(c.decl.testType)?.name}<PlanSource decl={c.decl} /></span>
                      <span className="mono secondary">until {hm(c.endMs)}</span>
                    </div>
                  ))}
                  {own.length ? own.map((c, i) => (
                    <div className="cyc-row" key={c.decl.id}>
                      <span className="secondary" style={{ fontSize: 12 }}>Cycle {i + 1}</span>
                      <span><Chip r={{ tt: testType(c.decl.testType), status: S.status }} /> {testType(c.decl.testType)?.name}<PlanSource decl={c.decl} /></span>
                      <span className="mono">{fmtW(c)}</span>
                      {(c.decl.removed || []).length > 0 && <div className="cyc-out">
                        {/* one short line each; the full record is on hover */}
                        {c.decl.removed.map(r => <div key={r.serial} className="out-line" title={`${r.serial} taken out ${dayKey(r.at) === c.key ? hm(r.at) : `${dayLabel(dayKey(r.at)).split(',')[0]} ${hm(r.at)}`} — ${r.reason}${r.note ? `: ${r.note}` : ''}${r.by ? ` (${r.by})` : ''}`}>
                          <span className="mono">{r.serial.slice(-3)}</span> out {dayKey(r.at) === c.key ? hm(r.at) : `${dayLabel(dayKey(r.at)).split(',')[0]} ${hm(r.at)}`} · {r.reason === 'Other' ? r.note : r.reason}{r.by ? ` (${r.by})` : ''}</div>)}
                      </div>}
                      {/* a plan covering several days (or repeating weekly) is edited on the day it was set,
                          so Edit / Delete here would silently change the other days too */}
                      {c.decl.from === sel
                        ? <span className="cyc-acts">
                            {viewBtn(c)}
                            <button className="btn btn-sm" onClick={() => openForm(c.decl.id)}>Edit</button>
                            <button className="btn btn-sm" onClick={() => { if (confirm('Remove this cycle? What ran in it goes back to having no test set.')) commit(decls.filter(d => d.id !== c.decl.id)) }}>Delete</button>
                          </span>
                        : <span className="cyc-acts secondary" style={{ fontSize: 12 }}>
                            {viewBtn(c)}{viewBtn(c) ? ' ' : ''}part of the plan set on {dayLabel(c.decl.from).split(',').slice(0, 2).join(',')}{c.decl.repeat === 'weekly' ? ' (repeats weekly)' : ''} ·{' '}
                            <button type="button" className="link-btn" onClick={() => { const [y, m] = c.decl.from.split('-').map(Number); setYm({ y, m: m - 1 }); setSel(c.decl.from) }}>open that day to edit</button>
                          </span>}
                    </div>
                  )) : <p className="secondary" style={{ margin: '4px 0 10px' }}>{carried.length ? 'No new cycle starts on this day yet.' : 'No test set for this day.'}</p>}
                  <dl className="kv" style={{ marginTop: 10 }}>
                    <dt>Devices</dt><dd className="mono">{S.tt ? S.serials.length : '—'}</dd>
                    <dt>Cycles</dt><dd className="mono">{selRan.length ? amountOn(sel) : '—'}</dd>
                  </dl>
                  <div className="acts">
                    <button className="btn btn-primary" onClick={() => openForm(null)}
                      title={(own.length || carried.length) ? (nextCycleTimes(decls, sel).fromLast ? `Starts ${nextCycleTimes(decls, sel).startTime}, where the last one ends` : 'Pick its start and end in the form') : undefined}>
                      {own.length || carried.length ? '+ Start next cycle' : '+ Set a test for this day'}</button>
                  </div>
                </>
              })()}
            </div>
          </div>}

        </div>
      </div>
      <AllCycles cycles={cycles} decls={decls} onOpen={onOpenCycle} withCharge={withCharge} setWithCharge={setWithCharge} />
      <FwTestsLog DEV={DEV} />
    </div>
  )
}

// Every cycle the plan has produced, newest first: one row per bench cycle (devices starting
// the same test within 3 h, as everywhere else). A click opens the test with that cycle picked.
// Runs no plan claimed ("Old cycles") are left out — they are not cycles of a planned test.
// The daily recharge (Charging Cycle, every charge since 25 Sep) is not a planned test, so it is
// hidden unless "Show charging cycles" is ticked (the user, 19 Nov 2026: so each day reads as what it
// was — a charge between two tests, not a gap).
function AllCycles({ cycles, decls, onOpen, withCharge, setWithCharge }) {
  const [open, setOpen] = useState(false) // a drop-down, closed by default (the user, 10 Nov 2026)
  const rows = useMemo(() => benchCycles(cycles.filter((c) => !FIELD_TEST_TYPES.has(c.testType) && (withCharge || c.testType !== CHARGE))).reverse().map((b) => {
    const avg = (xs) => { const v = xs.filter((x) => x != null && Number.isFinite(x)); return v.length ? v.reduce((a, x) => a + x, 0) / v.length : null }
    const temps = b.list.map((c) => c.maxTemp).filter((x) => x != null)
    return { b, devices: new Set(b.list.map((c) => c.serial)).size,
      start: Math.min(...b.list.map((c) => c.start)), end: Math.max(...b.list.map((c) => c.end ?? c.start)),
      running: b.list.some((c) => c.inProgress),
      bStart: avg(b.list.map((c) => c.startBattery)), bEnd: avg(b.list.map((c) => c.endBattery)),
      peak: temps.length ? Math.max(...temps) : null, charge: b.testType === CHARGE,
      out: b.testType === CHARGE ? [] : takenOutOf(decls, b.start) }
  }), [cycles, decls, withCharge])
  const nCharge = rows.filter((r) => r.charge).length
  const date = (t) => new Date(t).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' }).replace('Sept', 'Sep')
  const endText = (r) => r.running ? 'running' : dayKey(r.end) === dayKey(r.start) ? hm(r.end)
    : `${new Date(r.end).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' }).replace('Sept', 'Sep')}, ${hm(r.end)}`
  const pct = (v) => (v == null ? '—' : `${Math.round(v)}%`)
  return (
    <div className="card" style={{ marginTop: 16 }}>
      <div className="card-head" role="button" tabIndex={0} aria-expanded={open} style={{ cursor: 'pointer' }}
        onClick={() => setOpen(o => !o)} onKeyDown={e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); setOpen(o => !o) } }}>
        <div><h2><span aria-hidden="true" style={{ display: 'inline-block', width: 16 }}>{open ? '▾' : '▸'}</span>All cycles</h2>
        <div className="card-sub">{rows.length} cycle{rows.length === 1 ? '' : 's'}{withCharge ? ` (${nCharge} charging)` : ''}, newest first{open ? " · battery is the average of the cycle's devices · click a row to open that cycle" : ' · click to show'}</div></div>
        <label style={{ marginLeft: 'auto', display: 'flex', alignItems: 'center', gap: 6, fontSize: 12.5, cursor: 'pointer', whiteSpace: 'nowrap' }}
          onClick={(e) => e.stopPropagation()} onKeyDown={(e) => e.stopPropagation()}
          title="Also list each charge (the daily recharge), so every day shows what it was">
          <input type="checkbox" checked={withCharge} onChange={(e) => { setWithCharge(e.target.checked); if (e.target.checked) setOpen(true) }} />
          Show charging cycles</label></div>
      {open && <div className="card-body">
        {!rows.length ? <p className="secondary">{withCharge ? 'No cycle has run yet.' : 'No planned cycle has run yet.'}</p> :
          <div className="table-wrap" style={{ maxHeight: 520 }}>
            <SortTable caption="All cycles" head={[{ label: 'Date' }, { label: 'Test', style: { textAlign: 'left' } }, { label: 'Devices' }, { label: 'Start' }, { label: 'End' },
              { label: 'Battery start' }, { label: 'Battery end' }, { label: 'Highest temp' }, { label: 'Taken out', style: { textAlign: 'left' } }]}>
              {rows.map((r) => (
                <tr key={r.b.key} className="row-link" onClick={() => onOpen?.(r.b.testType, r.b.key)} title={`Open ${r.b.testType}, this cycle`}
                  style={r.charge ? { color: 'var(--text-secondary)' } : undefined}>
                  <td>{date(r.start)}</td>
                  <td style={{ textAlign: 'left' }}>{r.charge ? <>⚡ {r.b.testType}</> : r.b.testType}</td>
                  <td>{r.devices}</td>
                  <td>{hm(r.start)}</td>
                  <td>{endText(r)}</td>
                  <td>{pct(r.bStart)}</td>
                  <td>{pct(r.bEnd)}</td>
                  <td style={{ color: r.peak != null && r.peak >= TEMP_LIMIT ? 'var(--bad)' : undefined }}>{r.peak != null ? `${r.peak.toFixed(1)} °C` : '—'}</td>
                  <td style={{ textAlign: 'left' }} title={r.out.map(takenOutText).join('\n') || undefined}>
                    {r.out.length ? <>{r.out.length} <span className="secondary mono" style={{ fontSize: 11.5 }}>· {r.out.map((x) => x.serial.slice(-3)).join(', ')}</span></> : <span className="secondary">—</span>}</td>
                </tr>
              ))}
            </SortTable>
          </div>}
      </div>}
    </div>
  )
}

const Chip = ({ r }) => r.tt
  ? <span className="tt-chip" style={{ '--tt': `var(--tt-${ttSlot(r.tt.id)})` }}>{r.tt.code}<span className="g">{STATUS[r.status].glyph}</span></span>
  : r.status === 'inferred' ? <span className="tt-chip inferred">?<span className="g">▨</span></span> : null

function DeclForm({ form, setForm, DEV, decls, onCancel, onSave }) {
  const editing = decls.some(d => d.id === form.id)
  const set = (k, v) => setForm(f => ({ ...f, [k]: v }))
  const span = (() => {
    const st = form.from && form.startTime ? new Date(`${form.from}T${form.startTime}`).getTime() : NaN
    const en = (form.endDate || form.from) && form.endTime ? new Date(`${form.endDate || form.from}T${form.endTime}`).getTime() : NaN
    if (!(en > st)) return { ok: false }
    const h = (en - st) / 3600e3, days = daysBetween(form.from, form.endDate || form.from)
    return { ok: true, text: `${h % 1 ? h.toFixed(1) : h} h long`, label: days === 0 ? 'same day' : days === 1 ? 'ends the next day' : `ends ${days} days later` }
  })()
  const repeatOk = (form.repeat || 'none') === 'none' || (form.to && form.to > form.from)
  // Devices: every one listed with a checkbox and a search. All ticked is stored as "all"
  // (so a device added to the group later is included); otherwise the exact serials.
  const allSerials = DEV.map(d => d.serial).sort()
  const ticked = new Set(groupSerials(form.group, DEV))
  const [devQ, setDevQ] = useState('')
  const shownDev = allSerials.filter(sn => sn.toLowerCase().includes(devQ.trim().toLowerCase()))
  const setTicked = next => set('group', next.size === allSerials.length ? { kind: 'all' } : { kind: 'serials', serials: [...next].sort() })
  const toggleDev = sn => { const n = new Set(ticked); n.has(sn) ? n.delete(sn) : n.add(sn); setTicked(n) }
  return (
    <div className="card">
      <div className="card-head"><div><h2>{editing ? 'Edit the test' : 'Set a test'}</h2><div className="card-sub">{form.from ? (form.to && form.to !== form.from ? `${dayLabel(form.from)} to ${dayLabel(form.to)}` : dayLabel(form.from)) : 'pick a date'}</div></div>
        <button className="rp-x" aria-label="Close" title="Close" style={{ marginLeft: 'auto' }} onClick={onCancel}>×</button></div>
      <div className="card-body">
        <div className="field"><label htmlFor="f-type">Test type</label>
          <span className="ver" style={{ display: 'block' }}>
            <select id="f-type" style={{ width: '100%' }} value={form.testType} onChange={e => set('testType', e.target.value)}>
              <optgroup label="Frequent">{TEST_TYPES.filter(t => t.frequent).map(t => <option key={t.id} value={t.id}>{t.name}</option>)}</optgroup>
              <optgroup label="Other">{TEST_TYPES.filter(t => !t.frequent).map(t => <option key={t.id} value={t.id}>{t.name}</option>)}</optgroup>
            </select></span>
          {testType(form.testType)?.about && <div className="hint" style={{ marginTop: 4 }}>{testType(form.testType).about}</div>}</div>
        {/* One cycle = one continuous stretch, start date+time to end date+time. Repeating it is
            a separate, explicit choice (it used to be implied by a From/To date range). */}
        <div>
          <div className="field"><label htmlFor="f-from">Start</label>
            <div className="dt-pair"><input className="input" id="f-from" type="date" value={form.from} onChange={e => set('from', e.target.value)} />
              <input className="input" aria-label="Start time" type="time" value={form.startTime || ''} onChange={e => set('startTime', e.target.value)} /></div></div>
          <div className="field"><label htmlFor="f-end-date">End</label>
            <div className="dt-pair"><input className="input" id="f-end-date" type="date" value={form.endDate || form.from} min={form.from} onChange={e => set('endDate', e.target.value)} />
              <input className="input" aria-label="End time" type="time" value={form.endTime || ''} onChange={e => set('endTime', e.target.value)} /></div></div>
        </div>
        <div className="help" style={{ margin: '-4px 0 10px' }}>{span.ok ? `${span.text} · ${span.label}` : <span style={{ color: 'var(--status-critical)' }}>The end must be after the start.</span>}</div>
        <div className="field"><label htmlFor="f-dev-q">Devices <span className="secondary" style={{ fontWeight: 400 }}>· {ticked.size} of {allSerials.length} ticked</span></label>
          <div className="dev-pick">
            <div className="dev-pick-bar">
              <input className="input" id="f-dev-q" type="search" placeholder="Search serials… (e.g. 044)" value={devQ} onChange={e => setDevQ(e.target.value)} />
              <button type="button" className="btn btn-sm" onClick={() => setTicked(new Set([...ticked, ...shownDev]))}>Select all</button>
              <button type="button" className="btn btn-sm" onClick={() => { const n = new Set(ticked); shownDev.forEach(sn => n.delete(sn)); setTicked(n) }}>Clear</button>
            </div>
            <div className="dev-pick-list">
              {shownDev.length ? shownDev.map(sn => (
                <label key={sn} className="dev-pick-item">
                  <input type="checkbox" checked={ticked.has(sn)} onChange={() => toggleDev(sn)} />
                  <span className="mono">{sn}</span>
                </label>
              )) : <span className="secondary" style={{ padding: 6 }}>No serial matches “{devQ}”.</span>}
            </div>
          </div>
          {devQ && <div className="help" style={{ marginTop: 4 }}>Select all and Clear apply to the {shownDev.length} serials shown.</div>}
        </div>
        <div className="grid grid-2">
          <div className="field"><label htmlFor="f-repeat">Repeat</label>
            <span className="ver" style={{ display: 'block' }}>
              <select id="f-repeat" style={{ width: '100%' }} value={form.repeat || 'none'} onChange={e => set('repeat', e.target.value)}>
                <option value="none">Does not repeat</option><option value="daily">Every day</option><option value="weekly">Every week, same weekday</option>
              </select></span></div>
          {(form.repeat || 'none') !== 'none' && <div className="field"><label htmlFor="f-until">Until</label>
            <input className="input" id="f-until" type="date" min={form.from} value={form.to && form.to > form.from ? form.to : ''} onChange={e => set('to', e.target.value)} /></div>}
        </div>
        <div className="field"><label htmlFor="f-by">Set by</label><input className="input" id="f-by" value={form.by || ''} placeholder="optional" onChange={e => set('by', e.target.value)} /></div>
        <div className="help" style={{ marginBottom: 12 }}>A device's discharge belongs to the planned cycle it starts in, even if it finishes after that cycle ends. Discharges starting outside every planned cycle count as having no test set.</div>
        {(() => {
          // clashes this cycle would make with the cycles already set, on its first day
          const others = decls.filter(d => d.id !== form.id)
          const clash = form.from ? overlapsOn(others, form.from, DEV, { ...form, id: form.id || '__new', at: Infinity, spanDays: daysBetween(form.from, form.endDate || form.from), to: (form.repeat || 'none') === 'none' ? form.from : form.to }).filter(o => o.a.decl.id === (form.id || '__new') || o.b.decl.id === (form.id || '__new')) : []
          return clash.length ? <div className="overlap-warn" role="alert">
            {clash.map((o, i) => { const other = o.a.decl.id === (form.id || '__new') ? o.b : o.a
              return <div key={i}><b>⚠ Overlaps {testType(other.decl.testType)?.name}</b> ({hm(other.startMs)} → {hm(other.endMs)}) from {hm(o.from)} to {hm(o.to)} on {o.shared} shared device{o.shared === 1 ? '' : 's'}.</div> })}
            <div>You can still save — cycles starting in the overlap will count as this cycle, since it is the newest.</div>
          </div> : null
        })()}
        <div className="form-actions">
          <button className="btn" onClick={onCancel}>Cancel</button>
          <button className="btn btn-primary" disabled={!form.from || !ticked.size || !span.ok || !repeatOk} title={!ticked.size ? 'Tick at least one device' : !span.ok ? 'The end must be after the start' : !repeatOk ? 'Pick the last day it repeats' : undefined} onClick={() => { const { endDate, ...rest } = form; const rep = form.repeat || 'none'
            onSave({ ...rest, spanDays: daysBetween(form.from, endDate || form.from), repeat: rep === 'weekly' ? 'weekly' : 'none', to: rep === 'none' ? form.from : form.to }) }}>{editing ? 'Save changes' : 'Save test'}</button>
        </div>
      </div>
    </div>
  )
}

function MonthSummary({ ym, counts, inMonth }) {
  const typed = inMonth.filter(c => c.r.tt).length
  // every cycle coming up, not one per day: a day with WL then RC lists both
  const upcoming = inMonth.filter(c => c.key >= todayKey() && c.r.tt)
    .flatMap(c => (c.r.cycles?.length ? c.r.cycles : [{ decl: null, startMs: null }]).map((x, i) => ({ c, x, i }))).slice(0, 6)
  return (
    <div className="card">
      <div className="card-head"><h3>{monthLabel(ym.y, ym.m)}</h3><span className="card-sub">{LAB_VENUE}</span></div>
      <div className="card-body">
        <div className="big num">{inMonth.length ? Math.round(typed / inMonth.length * 100) : 0}%<small>of days have a test set</small></div>
        <dl className="kv" style={{ marginTop: 12 }}>
          <dt>◆ Planned</dt><dd>{counts.declared || 0}</dd>
          <dt>● Planned &amp; ran</dt><dd style={{ color: 'var(--status-good)' }}>{counts.confirmed || 0}</dd>
          <dt title="The devices ran but nobody said which test — open that day and set its test to turn it into “Planned & ran”.">▨ Ran, no test set</dt><dd style={{ color: counts.inferred ? 'var(--status-warning)' : 'inherit' }}>{counts.inferred || 0}</dd>
          <dt>○ No test, no cycle</dt><dd>{counts.unclassified || 0}</dd>
        </dl>
        {upcoming.length ? (
          <div style={{ marginTop: 14 }}>
            <div className="stat-label" style={{ marginBottom: 6 }}>Coming up</div>
            {upcoming.map(({ c, x, i }) => {
              const tt = x.decl ? testType(x.decl.testType) : c.r.tt
              return <div className="row-item" key={c.key + i} style={{ paddingLeft: 0, paddingRight: 0 }}>
                <Chip r={{ tt, status: c.r.status }} /><span className="grow">{tt?.name}</span>
                <span className="secondary">{day(c.date)}{x.startMs ? ` · ${hm(x.startMs)}` : ''}</span>
              </div>
            })}
          </div>
        ) : null}
      </div>
    </div>
  )
}
