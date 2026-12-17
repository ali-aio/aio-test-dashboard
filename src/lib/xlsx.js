// The first sheet of an .xlsx (or a .csv) as rows of cells, in the browser, with no library: an .xlsx is a zip of XML
// files, read here with DecompressionStream('deflate-raw') (every current browser, and Node 18+ for the tests).
// Enough for the lab's own sheets (shared strings, inline strings, numbers); formulas give their cached value.

const u16 = (b, o) => b[o] | (b[o + 1] << 8);
const u32 = (b, o) => (b[o] | (b[o + 1] << 8) | (b[o + 2] << 16) | (b[o + 3] << 24)) >>> 0;

async function inflate(data) {
  const s = new Blob([data]).stream().pipeThrough(new DecompressionStream('deflate-raw'));
  return new Uint8Array(await new Response(s).arrayBuffer());
}

/** zip bytes → Map(name → Uint8Array), only the files `want` accepts */
export async function unzip(buf, want = () => true) {
  const b = new Uint8Array(buf);
  let e = b.length - 22;
  while (e >= 0 && u32(b, e) !== 0x06054b50) e--;
  if (e < 0) throw new Error('not an .xlsx file (no zip directory)');
  const n = u16(b, e + 10); let p = u32(b, e + 16);
  const out = new Map(), dec = new TextDecoder();
  for (let i = 0; i < n; i++) {
    if (u32(b, p) !== 0x02014b50) break;
    const method = u16(b, p + 10), csize = u32(b, p + 20), nlen = u16(b, p + 28), xlen = u16(b, p + 30), clen = u16(b, p + 32), off = u32(b, p + 42);
    const name = dec.decode(b.subarray(p + 46, p + 46 + nlen));
    p += 46 + nlen + xlen + clen;
    if (!want(name)) continue;
    const start = off + 30 + u16(b, off + 26) + u16(b, off + 28), raw = b.subarray(start, start + csize);
    out.set(name, method === 0 ? raw : method === 8 ? await inflate(raw) : null);
  }
  return out;
}

const unxml = s => s.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&#(\d+);/g, (_, d) => String.fromCharCode(+d)).replace(/&amp;/g, '&');
const texts = s => [...s.matchAll(/<t(?:\s[^>]*)?>([\s\S]*?)<\/t>/g)].map(m => unxml(m[1])).join('');
const colIndex = ref => { let n = 0; for (const c of ref.replace(/\d+$/, '')) n = n * 26 + (c.charCodeAt(0) - 64); return n - 1; };

/** .xlsx bytes → rows (arrays of cells) of its first sheet */
export async function readXlsx(buf) {
  const files = await unzip(buf, n => n === 'xl/sharedStrings.xml' || /^xl\/worksheets\/sheet\d+\.xml$/.test(n) || n === 'xl/workbook.xml' || n === 'xl/_rels/workbook.xml.rels');
  const dec = new TextDecoder();
  const get = n => (files.get(n) ? dec.decode(files.get(n)) : null);
  const shared = [...(get('xl/sharedStrings.xml') || '').matchAll(/<si>([\s\S]*?)<\/si>/g)].map(m => texts(m[1]));
  // the first sheet in the workbook's order (its file is named in the relationships)
  let sheet = null;
  const first = (get('xl/workbook.xml') || '').match(/<sheet\b[^>]*r:id="([^"]+)"/);
  if (first) { const rel = (get('xl/_rels/workbook.xml.rels') || '').match(new RegExp(`<Relationship\\b[^>]*Id="${first[1]}"[^>]*Target="([^"]+)"`)) || (get('xl/_rels/workbook.xml.rels') || '').match(new RegExp(`<Relationship\\b[^>]*Target="([^"]+)"[^>]*Id="${first[1]}"`))
    if (rel) sheet = get('xl/' + rel[1].replace(/^\/?xl\//, '')); }
  sheet = sheet || get('xl/worksheets/sheet1.xml') || get([...files.keys()].find(k => k.startsWith('xl/worksheets/')) || '');
  if (!sheet) throw new Error('no sheet in the file');
  const rows = [];
  for (const rm of sheet.matchAll(/<row\b[^>]*>([\s\S]*?)<\/row>/g)) {
    const row = [];
    for (const cm of rm[1].matchAll(/<c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g)) {
      const attrs = cm[1], body = cm[2] || '';
      const ref = (attrs.match(/\br="([A-Z]+\d+)"/) || [])[1], t = (attrs.match(/\bt="(\w+)"/) || [])[1];
      const v = (body.match(/<v>([\s\S]*?)<\/v>/) || [])[1];
      const val = t === 's' ? shared[+v] ?? '' : t === 'inlineStr' ? texts(body) : t === 'str' || t === 'b' || t === 'e' ? unxml(v ?? '') : v == null ? '' : +v;
      row[ref ? colIndex(ref) : row.length] = val;
    }
    rows.push(Array.from(row, x => x ?? ''));
  }
  return rows;
}

/** CSV text → rows (quotes, commas and new lines inside quotes) */
export function readCsv(text) {
  const rows = []; let row = [], cell = '', q = false;
  const s = String(text).replace(/^﻿/, '');
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (q) { if (c === '"' && s[i + 1] === '"') { cell += '"'; i++ } else if (c === '"') q = false; else cell += c; continue; }
    if (c === '"') q = true; else if (c === ',') { row.push(cell); cell = '' } else if (c === '\n' || c === '\r') { if (c === '\r' && s[i + 1] === '\n') i++; row.push(cell); rows.push(row); row = []; cell = '' } else cell += c;
  }
  if (cell || row.length) { row.push(cell); rows.push(row) }
  return rows.filter(r => r.some(x => String(x).trim()));
}

/** a picked File → rows */
export async function readSheetFile(file) {
  if (/\.csv$/i.test(file.name)) return readCsv(await file.text());
  return readXlsx(await file.arrayBuffer());
}
