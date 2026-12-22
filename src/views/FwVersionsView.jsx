import React, { useEffect, useState } from 'react'
import { FW_VERSIONS, withFwEdits, fwUpdatedAt, fwDay, cleanVersions, MAX_VERSIONS, MAX_VERSION_LEN } from '../lib/fwVersions.js'
import { fwVersionEdits } from '../lib/data.js'
import { fmtDate } from '../lib/fmt.js'

// FW versions tab: every kind of device and the versions it runs (the list in src/lib/fwVersions.js, with the
// lab's edits from the lab laptop laid over it — Edit on a card, the user, 18 Dec 2026).
// A header with the totals, then one card per device type: a drawn icon, its accent colour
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

const who = () => { try { return localStorage.getItem('declaredBy') || '' } catch (e) { return '' } }

// A card's versions as text boxes: change, remove (×), add, reorder by typing; Save sends the whole list.
function EditVersions({ row, onSave, onCancel }) {
  const [list, setList] = useState(row.versions.length ? row.versions : [''])
  const [busy, setBusy] = useState(false), [err, setErr] = useState('')
  const set = (i, v) => setList(l => l.map((x, k) => k === i ? v : x))
  const save = async () => {
    setBusy(true); setErr('')
    const e = await onSave(cleanVersions(list))
    if (e) { setErr(e); setBusy(false) }
  }
  return (
    <div className="fwv-edit">
      {list.map((v, i) => (
        <div key={i} className="fwv-edit-row">
          <span className="fwv-n">{i + 1}</span>
          <input className="control mono" value={v} maxLength={MAX_VERSION_LEN} autoFocus={i === list.length - 1} placeholder="Version"
            aria-label={`${row.device} version ${i + 1}`} onChange={e => set(i, e.target.value)}
            onKeyDown={e => { if (e.key === 'Enter') save(); if (e.key === 'Escape') onCancel() }} />
          <button type="button" className="fwv-copy" title="Remove this version" aria-label={`Remove version ${i + 1}`}
            onClick={() => setList(l => l.filter((_, k) => k !== i))}>
            <svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true"><path d="M4 4l8 8M12 4l-8 8" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" /></svg>
          </button>
        </div>
      ))}
      <div className="fwv-edit-actions">
        <button type="button" className="link-btn" disabled={busy || list.length >= MAX_VERSIONS} onClick={() => setList(l => [...l, ''])}>+ Add a version</button>
        <span className="header-spacer" />
        <button type="button" className="btn btn-sm" disabled={busy} onClick={onCancel}>Cancel</button>
        <button type="button" className="btn btn-sm btn-primary" disabled={busy} onClick={save}>{busy ? 'Saving…' : 'Save'}</button>
      </div>
      {err && <div className="error-text">{err}</div>}
    </div>
  )
}

export default function FwVersionsView() {
  const [edits, setEdits] = useState(null)
  const [editing, setEditing] = useState(null)
  useEffect(() => { fwVersionEdits().then(j => { if (j.ok && j.edits) setEdits(j.edits) }).catch(() => {}) }, [])
  const rows = withFwEdits(edits)
  const total = rows.reduce((n, r) => n + r.versions.length, 0)
  const shown = rows.map((r, i) => ({ ...r, accent: `var(--series-${(i % 8) + 1})` }))
  // null = saved; else the reason, shown in the card (the boxes stay open with what was typed)
  const save = async (device, versions) => {
    try {
      const j = await fwVersionEdits({ device, versions, by: who() })
      if (!j.ok || !j.edits) return j.error || `Couldn't save (HTTP ${j.http}) — the versions are kept on the lab laptop`
      setEdits(j.edits); setEditing(null); return null
    } catch (e) { return `Couldn't save: ${e.message}` }
  }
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
            <span className="fwv-stat">Updated <b>{fmtDate(fwUpdatedAt(edits))}</b></span>
          </div>
        </div>
      </section>
      <div className="fwv-grid">
          {shown.map(r => (
            <article key={r.device} className="fwv-card" style={{ '--acc': r.accent }}>
              <header className="fwv-card-head">
                <span className="fwv-icon"><Icon kind={r.kind} /></span>
                <div className="fwv-card-title">
                  <div className="fwv-name">{r.device}{r.maker && <span className="fwv-maker"> ({r.maker})</span>}</div>
                  <div className="fwv-count" title={r.editedAt ? `Edited ${new Date(r.editedAt).toLocaleString()}${r.editedBy ? ` by ${r.editedBy}` : ''}` : undefined}>
                    {r.versions.length === 1 ? '1 version' : `${r.versions.length} versions`}{r.editedAt ? ` · edited ${fmtDate(fwDay(r.editedAt))}` : ''}
                  </div>
                </div>
                {editing !== r.device && (
                  <button type="button" className="fwv-copy fwv-edit-btn" title={`Edit ${r.device}'s versions`} aria-label={`Edit ${r.device}'s versions`} onClick={() => setEditing(r.device)}>
                    <svg viewBox="0 0 16 16" width="15" height="15" aria-hidden="true"><path d="M2.5 13.5l.6-2.9 7.6-7.6a1.3 1.3 0 0 1 1.8 0l.5.5a1.3 1.3 0 0 1 0 1.8l-7.6 7.6-2.9.6zM9.6 4.1l2.3 2.3" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round" /></svg>
                  </button>
                )}
              </header>
              {editing === r.device
                ? <EditVersions row={r} onSave={v => save(r.device, v)} onCancel={() => setEditing(null)} />
                : r.versions.length
                  ? <ul className="fwv-list">{r.versions.map((v, i) => <Version key={v} v={v} n={i + 1} />)}</ul>
                  : <div className="fwv-none">No version set</div>}
            </article>
          ))}
      </div>
    </div>
  )
}
