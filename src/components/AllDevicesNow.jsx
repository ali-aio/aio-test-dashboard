import React, { useState } from 'react'
import { SortTable } from './SortTable.jsx'
import { online, byBenchOrder, onBenchAt } from '../lib/device.js'
import { stateCode, SPAN_LABEL } from '../lib/hostApp.js'
import { padText } from '../lib/pad.js'
import { ago, dt } from '../lib/format.js'

// Every lab device on Today, what it is doing now (the user, 13 Dec 2026: "in Today all devices should be showing, which devices are
// doing what"): the cycle / section it is in (or a firmware test, taken out, off the lab list, not in a cycle), on charge / on battery /
// silent, battery, app, WLC, last check-in. `inCycle(serial)` -> a label or null, from TodayView's sections.
// Two parts: part="chips" (the Devices now row, under Show cycles) and part="card" (the drop-down, last on Today — the user, 14 Dec 2026:
// "move all devices drop down to the bottom end"). They share `view` = { pick, open, setPick, setOpen } from useAllDevicesView.
export function useAllDevicesView() {
  const [pick, setPick] = useState(null), [open, setOpen] = useState(false)
  return { pick, open, setPick, setOpen }
}
export default function AllDevicesNow({ fleet, inCycle, outOf, fwOf, now, part, view }) {
  const { open, setOpen, pick, setPick } = view
  const devs = [...fleet.DEV, ...(fleet.GONE || [])].slice().sort((a, b) => byBenchOrder(a.serial, b.serial))
  const rows = devs.map(d => {
    const s = d.snap, e = (s && (typeof s.extra === 'string' ? safe(s.extra) : s.extra)) || {}
    const seen = s ? Date.parse(s.last_seen_at) : null, live = !!s && online(d)
    const doing = !onBenchAt(d.serial, now) ? 'Off the lab list' : fwOf(d.serial) ? `Firmware test: ${fwOf(d.serial)}` : inCycle(d.serial) || (outOf(d.serial) ? `Taken out of ${outOf(d.serial)}` : 'Not in a cycle')
    const state = !s ? 'Not in the MDM\'s list' : !live ? (s.battery_pct <= 5 ? 'Powered off (ran down)' : 'Not reporting') : s.charging ? 'On charge' : 'On battery'
    const app = !live ? '—' : SPAN_LABEL[stateCode(fleet.hostAppNow?.get(d.serial))] || '—'
    const wlc = !live ? '—' : padText(e.wlc_status) || '—'
    return { d, s, seen, live, doing, state, app, wlc }
  })
  const reporting = rows.filter(r => r.live).length
  // a row of chips like Show cycles: every state with its count, so the whole lab is in view at once (the user, 14 Dec 2026);
  // a click narrows the table below to that state, a second click shows them all again
  const groups = STATES.map(st => ({ ...st, n: rows.filter(r => r.state === st.label).length })).filter(g => g.n)
  const list = pick ? rows.filter(r => r.state === pick) : rows
  if (part === 'chips') return (
    <div className="cycle-picker" role="group" aria-label="Device states">
      <span className="cycle-picker-title">Devices now</span>
      {groups.map(g => (
        <button key={g.label} type="button" className={`cycle-pick${pick === g.label ? ' on' : ''}`} aria-pressed={pick === g.label}
          title={pick === g.label ? 'Show every device again' : `Show only the devices ${g.label.toLowerCase()}`}
          onClick={() => {
            const off = pick === g.label
            setPick(off ? null : g.label); setOpen(true)
            if (!off) setTimeout(() => document.getElementById('all-devices-now')?.scrollIntoView({ behavior: 'smooth', block: 'start' }), 50)
          }}>
          <span className="cycle-pick-dot" style={{ background: g.color }} />{g.label} <span className="secondary">· {g.n} device{g.n === 1 ? '' : 's'}</span>
        </button>
      ))}
    </div>
  )
  return (
    <div className="card" id="all-devices-now">
      <div className="card-head" role="button" tabIndex={0} aria-expanded={open} style={{ cursor: 'pointer' }}
        onClick={() => setOpen(o => !o)} onKeyDown={ev => { if (ev.key === 'Enter' || ev.key === ' ') { ev.preventDefault(); setOpen(o => !o) } }}>
        <h2><span aria-hidden="true" style={{ display: 'inline-block', width: 16 }}>{open ? '▾' : '▸'}</span>All devices now ({pick ? `${list.length} of ${rows.length}` : rows.length})</h2>
        <span className="secondary">{pick ? `${pick} · ` : ''}{reporting} reporting · what each device is doing</span>
      </div>
      {open && <div className="scroll-x all-devices"><SortTable head={[{ label: 'Device' }, { label: 'Doing' }, { label: 'State' }, { label: 'Battery', className: 'r' }, { label: 'App' }, { label: 'WLC' }, { label: 'Last seen', className: 'r' }]}>
        {list.map(({ d, s, seen, live, doing, state, app, wlc }) => (
          <tr key={d.serial}>
            <td className="mono"><a className="link-btn plain-link mono" href={`#/nx/device/${d.serial}`}>{d.serial}</a></td>
            <td>{doing}</td>
            <td className={live ? '' : 'down-note'}>{state}</td>
            <td className="r mono" style={live ? undefined : { color: 'var(--text-secondary)' }}>{s ? `${s.battery_pct}%` : '—'}</td>
            <td>{app}</td>
            <td>{wlc}</td>
            <td className="r" data-sort={seen ?? 0} title={seen ? dt(seen) : undefined}>{seen ? (live ? ago(seen) : `${ago(seen)} · ${dt(seen)}`) : '—'}</td>
          </tr>
        ))}
      </SortTable></div>}
    </div>
  )
}

const STATES = [
  { label: 'On battery', color: 'var(--warn)' },
  { label: 'On charge', color: 'var(--ok)' },
  { label: 'Powered off (ran down)', color: 'var(--bad)' },
  { label: 'Not reporting', color: 'var(--text-secondary)' },
  { label: "Not in the MDM's list", color: 'var(--border-strong)' },
]

const safe = (t) => { try { return JSON.parse(t) } catch { return {} } }
