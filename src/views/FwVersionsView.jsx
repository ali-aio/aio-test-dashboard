import React, { useMemo, useState } from 'react'
import { FW_VERSIONS, FW_UPDATED } from '../lib/fwVersions.js'
import { fmtDate } from '../lib/fmt.js'

// FW versions tab: every kind of device and the versions it runs (static list, src/lib/fwVersions.js).
// A header with the totals and a search, then one card per device type: a drawn icon, its accent colour
// (the chart palette, in order), and each version with a copy button.

const ICONS = {
  tablet: <><rect x="4" y="3" width="16" height="12" rx="2" /><path d="M9 19h6M12 15v4M7 21h10" /></>,
  kiosk: <><rect x="6" y="2" width="12" height="15" rx="2" /><path d="M9 6h6M9 9h6M9 12h3M12 17v3M8 22h8" /></>,
  pos: <><rect x="4" y="3" width="16" height="10" rx="2" /><path d="M8 13l-2 5h12l-2-5M5 21h14" /><path d="M8 7h5" /></>,
  kds: <><rect x="2" y="4" width="20" height="13" rx="2" /><path d="M6 8h4M6 11h4M14 8h4M14 11h4M8 21h8M12 17v4" /></>,
  board: <><rect x="2" y="5" width="20" height="12" rx="1.5" /><path d="M5 9h5M5 12h4M13 9h6M13 12h5M7 17v3M17 17v3" /></>,
  handheld: <><rect x="7" y="2" width="10" height="20" rx="2.5" /><path d="M11 18.5h2M9 5h6" /></>,
}
const Icon = ({ kind }) => (
  <svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    {ICONS[kind] || ICONS.tablet}
  </svg>
)

// long build strings wrap only after a dot, dash or underscore, never inside a token
const breakable = v => v.split(/(?<=[._-])/).flatMap((p, i) => i ? [<wbr key={i} />, p] : [p])

function Version({ v, n }) {
  const [copied, setCopied] = useState(false)
  const copy = () => navigator.clipboard?.writeText(v).then(() => { setCopied(true); setTimeout(() => setCopied(false), 1200) }, () => {})
  return (
    <li className={`fwv-row${copied ? ' is-copied' : ''}`}>
      <span className="fwv-n">{n}</span>
      <span className="fwv-text">{breakable(v)}</span>
      <button type="button" className="fwv-copy" onClick={copy} title={copied ? 'Copied' : `Copy ${v}`} aria-label={`Copy ${v}`}>
        {copied
          ? <svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true"><path d="M3.5 8.5l3 3 6-7" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" /></svg>
          : <svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true"><rect x="5.5" y="5.5" width="8" height="8" rx="1.6" fill="none" stroke="currentColor" strokeWidth="1.4" /><path d="M10.5 3.5v-.5a1 1 0 0 0-1-1h-6a1 1 0 0 0-1 1v6a1 1 0 0 0 1 1h.5" fill="none" stroke="currentColor" strokeWidth="1.4" /></svg>}
      </button>
    </li>
  )
}

export default function FwVersionsView() {
  const [q, setQ] = useState('')
  const total = FW_VERSIONS.reduce((n, r) => n + r.versions.length, 0)
  const shown = useMemo(() => {
    const s = q.trim().toLowerCase()
    return FW_VERSIONS.map((r, i) => ({ ...r, accent: `var(--series-${(i % 8) + 1})` }))
      .filter(r => !s || r.device.toLowerCase().includes(s) || r.versions.some(v => v.toLowerCase().includes(s)))
  }, [q])
  return (
    <div className="view-stack fwv">
      <section className="fwv-hero">
        <div className="fwv-hero-text">
          <span className="fwv-eyebrow">Fleet software</span>
          <h1 className="fwv-title">Firmware versions</h1>
          <p className="fwv-sub">What every AIO device type runs today.</p>
          <div className="fwv-stats">
            <span className="fwv-stat"><b>{FW_VERSIONS.length}</b> device types</span>
            <span className="fwv-stat"><b>{total}</b> versions in use</span>
            <span className="fwv-stat">Updated <b>{fmtDate(FW_UPDATED)}</b></span>
          </div>
        </div>
        <label className="fwv-search">
          <svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true"><circle cx="7" cy="7" r="4.5" fill="none" stroke="currentColor" strokeWidth="1.5" /><path d="M10.5 10.5 14 14" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" /></svg>
          <input type="search" placeholder="Search a device or version" value={q} onChange={e => setQ(e.target.value)} />
        </label>
      </section>
      {shown.length ? (
        <div className="fwv-grid">
          {shown.map(r => (
            <article key={r.device} className="fwv-card" style={{ '--acc': r.accent }}>
              <header className="fwv-card-head">
                <span className="fwv-icon"><Icon kind={r.kind} /></span>
                <div className="fwv-card-title">
                  <div className="fwv-name">{r.device}</div>
                  <div className="fwv-count">{r.versions.length === 1 ? '1 version' : `${r.versions.length} versions`}</div>
                </div>
              </header>
              <ul className="fwv-list">{r.versions.map((v, i) => <Version key={v} v={v} n={i + 1} />)}</ul>
            </article>
          ))}
        </div>
      ) : <div className="fwv-empty">No device or version matches “{q}”.</div>}
    </div>
  )
}
