// The firmware / OS build each kind of device runs, typed in by the lab (the user, 17 Dec 2026).
// Static: none of these but the T7 report to the MDM's testdata API, so edit this list when a version changes.
export const FW_UPDATED = '2026-12-17'
export const FW_VERSIONS = [
  { device: 'T7', kind: 'tablet', code: 'T7', versions: ['v2.2.004'] },
  { device: 'Kiosk 2.0', kind: 'kiosk', code: 'K2', versions: ['v1.1.046'] },
  { device: 'Kiosk 1.0', kind: 'kiosk', code: 'K1', versions: ['rk3568_r-userdebug-android11.0-LVDS1920x1080-R90-no_root-20261209'] },
  { device: 'POS', kind: 'pos', code: 'POS', versions: ['4.0.84', '4.0.79'] },
  { device: 'KDS', kind: 'kds', code: 'KDS', versions: ['1546 release-keys', '1241 release-keys', '577 release-keys'] },
  { device: 'MenuBoards', kind: 'board', code: 'MB', versions: ['TQ3C.230805.001.B2 release-keys'] },
  { device: 'MPOS', kind: 'handheld', code: 'MPOS', versions: ['AP3A.240905.015.A2.A146USQSFEYK3', 'UP1A.231005.007.A146USQU7DXE1'] },
]
