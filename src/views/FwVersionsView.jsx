import React from 'react'
import { Card } from '../components/Primitives.jsx'
import { FW_VERSIONS, FW_UPDATED } from '../lib/fwVersions.js'
import { fmtDate } from '../lib/fmt.js'

// FW versions tab: every kind of device and the versions it runs (static list, src/lib/fwVersions.js).
export default function FwVersionsView() {
  return (
    <div className="view-stack">
      <Card title="FW versions" sub={`Every device type and the versions in use · updated ${fmtDate(FW_UPDATED)}`} flush>
        <table className="data">
          <thead><tr><th style={{ textAlign: 'left' }}>Device</th><th style={{ textAlign: 'left', width: '100%' }}>Versions</th></tr></thead>
          <tbody>
            {FW_VERSIONS.map(r => (
              <tr key={r.device}>
                <td style={{ fontWeight: 600, whiteSpace: 'nowrap', verticalAlign: 'top' }}>{r.device}</td>
                <td className="mono" style={{ textAlign: 'left' }}>{r.versions.map(v => <div key={v}>{v}</div>)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </Card>
    </div>
  )
}
