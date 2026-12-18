// The FW versions screen's edits (the user, 18 Dec 2026: "add edit option so the user can edit the versions"). The built-in list is
// src/lib/fwVersions.js; this file holds the versions typed in since, per device type, laid over it. data/fw-versions.json
// (gitignored, like the plan); the dashboard's own file, nothing to do with the MDM.
//   GET  /api/fw-versions → { edits: { [device]: { versions: [..], at, by } } }
//   POST /api/fw-versions ← { device, versions: [..], by } → the same | { error }
import fs from 'node:fs';
import path from 'node:path';
import { FW_VERSIONS, cleanVersions } from '../src/lib/fwVersions.js';

export function createFwVersions(root) {
  const file = path.join(root, 'data', 'fw-versions.json');
  let edits = {};
  try { edits = JSON.parse(fs.readFileSync(file, 'utf8')).edits || {}; }
  catch (e) { if (e.code !== 'ENOENT') { console.error(`fw-versions.json unreadable: ${e.message}`); throw e; } }
  const save = () => {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file + '.tmp', JSON.stringify({ edits }, null, 1));
    fs.renameSync(file + '.tmp', file);
  };
  return {
    list: () => ({ edits }),
    post: (b) => {
      const device = String(b?.device || '');
      if (!FW_VERSIONS.some(r => r.device === device)) return { error: `"${device}" is not a device type on the list` };
      if (!Array.isArray(b.versions)) return { error: 'versions must be a list' };
      edits = { ...edits, [device]: { versions: cleanVersions(b.versions), at: Date.now(), by: String(b.by || '').slice(0, 60) } };
      save();
      return { edits };
    },
  };
}
