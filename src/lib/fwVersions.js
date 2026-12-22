// The firmware / OS build each kind of device runs, typed in by the lab (the user, 17 Dec 2026).
// Static: none of these but the T7 report to the MDM's testdata API, so edit this list when a version changes.
export const FW_UPDATED = '2026-12-22'
export const FW_VERSIONS = [
  { device: 'T7', kind: 'tablet', code: 'T7', versions: ['v2.2.004'] },
  { device: 'Kiosk 2.0', kind: 'kiosk', code: 'K2', versions: ['v1.1.046'] },
  { device: 'Kiosk 1.0', kind: 'kiosk', code: 'K1', versions: ['rk3568_r-userdebug-android11.0-LVDS1920x1080-R90-no_root-20261209'] },
  { device: 'POS', kind: 'pos', code: 'POS', versions: ['4.0.84', '4.0.79'] },
  { device: 'KDS', kind: 'kds', code: 'KDS', versions: ['1546 release-keys', '1241 release-keys', '577 release-keys'] },
  { device: 'KDS Flex', kind: 'kds', code: 'KDSF', versions: ['4.4.13'] }, // the user, 22 Dec 2026
  { device: 'MenuBoards', maker: 'Ihomemix', kind: 'board', code: 'MB', versions: ['TQ3C.230805.001.B2 release-keys'] },
  { device: 'MPOS', kind: 'handheld', code: 'MPOS', versions: ['AP3A.240905.015.A2.A146USQSFEYK3', 'UP1A.231005.007.A146USQU7DXE1'] },
]

// The lab can edit a type's versions on the FW versions screen (the user, 18 Dec 2026). The edits are kept on the lab laptop
// (server/fwVersions.mjs, data/fw-versions.json) as { edits: { [device]: { versions, at, by } } } and laid over the list above.
export const MAX_VERSIONS = 20, MAX_VERSION_LEN = 200

/** Typed-in versions made tidy: trimmed, empty and repeated ones dropped. */
export const cleanVersions = list => [...new Set((Array.isArray(list) ? list : []).map(v => String(v ?? '').trim().slice(0, MAX_VERSION_LEN)).filter(Boolean))].slice(0, MAX_VERSIONS)

/** The list as shown: each type's saved edit in place of its built-in versions. */
export const withFwEdits = (edits, base = FW_VERSIONS) => base.map(r => {
  const e = edits?.[r.device]
  return e && Array.isArray(e.versions) ? { ...r, versions: cleanVersions(e.versions), editedAt: e.at, editedBy: e.by || '' } : r
})

/** A moment as its local calendar day, "2026-12-18" (what fmtDate reads). */
export const fwDay = ms => { const d = new Date(ms), p = n => String(n).padStart(2, '0'); return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}` }

/** The day the list last changed: the newest edit's, else the built-in date. */
export const fwUpdatedAt = edits => {
  const last = Math.max(0, ...Object.values(edits || {}).map(e => +e?.at || 0))
  return last > Date.parse(FW_UPDATED) ? fwDay(last) : FW_UPDATED
}
