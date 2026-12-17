import React, { useState } from 'react'
import { FW_VERSIONS, FW_UPDATED } from '../lib/fwVersions.js'
import { fmtDate } from '../lib/fmt.js'

// FW versions tab: every kind of device and the versions it runs (static list, src/lib/fwVersions.js),
// one card each; a click on a version copies it.
function Version({ v }) {
  const [copied, setCopied] = useState(false)
  const copy = () => {
    navigator.clipboard?.writeText(v).then(() => { setCopied(true); setTimeout(() => setCopied(false), 1200) }, () => {})
  }
  return (
    <button type="button" className={`fwv-chip${copied ? ' is-copied' : ''}`} onClick={copy} title="Click to copy">
      <span className="fwv-text">{v}</span>
      <span className="fwv-copy" aria-live="polite">{copied ? 'Copied' : 'Copy'}</span>
    </button>
  )
}

export default function FwVersionsView() {
  const total = FW_VERSIONS.reduce((n, r) => n + r.versions.length, 0)
  return (
    <div className="view-stack">
      <div className="fwv-head">
        <div>
          <h1 className="fwv-title">FW versions</h1>
          <div className="fwv-sub">{FW_VERSIONS.length} device types · {total} versions in use · updated {fmtDate(FW_UPDATED)}</div>
        </div>
      </div>
      <div className="fwv-grid">
        {FW_VERSIONS.map(r => (
          <section key={r.device} className="fwv-card">
            <header className="fwv-card-head">
              <span className="fwv-badge" aria-hidden="true">{r.code}</span>
              <div className="fwv-name">{r.device}</div>
              <span className="fwv-count">{r.versions.length === 1 ? '1 version' : `${r.versions.length} versions`}</span>
            </header>
            <div className="fwv-list">{r.versions.map(v => <Version key={v} v={v} />)}</div>
          </section>
        ))}
      </div>
    </div>
  )
}
