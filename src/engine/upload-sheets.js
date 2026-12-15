// @ts-nocheck
// Tables from spreadsheets: CSV/TSV, Excel .xlsx and old Excel .xls. Returns [{ name, rows: string[][] }].
import { openZip, openOle } from './upload-zip.js';

const decodeText = (bytes) => {
  if (bytes[0] === 0xff && bytes[1] === 0xfe) return new TextDecoder('utf-16le').decode(bytes.subarray(2));
  if (bytes[0] === 0xfe && bytes[1] === 0xff) return new TextDecoder('utf-16be').decode(bytes.subarray(2));
  const t = new TextDecoder('utf-8').decode(bytes);
  return t.charCodeAt(0) === 0xfeff ? t.slice(1) : t;
};

/** Picks the separator by counting candidates outside quotes on the first lines. */
function guessSep(text) {
  const head = text.split(/\r?\n/).slice(0, 5).join('\n');
  let best = ',', bestN = -1;
  for (const sep of [',', ';', '\t', '|']) {
    let n = 0, q = false;
    for (const ch of head) { if (ch === '"') q = !q; else if (ch === sep && !q) n++; }
    if (n > bestN) { best = sep; bestN = n; }
  }
  return best;
}

export function parseCsv(text, sep = null) {
  sep = sep || guessSep(text);
  const rows = []; let row = []; let cell = ''; let q = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (q) { if (ch === '"') { if (text[i + 1] === '"') { cell += '"'; i++; } else q = false; } else cell += ch; continue; }
    if (ch === '"' && cell === '') { q = true; continue; }
    if (ch === sep) { row.push(cell); cell = ''; continue; }
    if (ch === '\n' || ch === '\r') { if (ch === '\r' && text[i + 1] === '\n') i++; row.push(cell); rows.push(row); row = []; cell = ''; continue; }
    cell += ch;
  }
  if (cell !== '' || row.length) { row.push(cell); rows.push(row); }
  return rows.map((r) => r.map((c) => c.trim())).filter((r) => r.some((c) => c !== ''));
}

export const csvTables = (bytes) => [{ name: 'CSV', rows: parseCsv(decodeText(bytes)) }];
export { decodeText };

const unesc = (s) => s.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&#x([0-9a-f]+);/gi, (_, h) => String.fromCodePoint(parseInt(h, 16))).replace(/&#(\d+);/g, (_, d) => String.fromCodePoint(+d)).replace(/&amp;/g, '&');
const textOf = (xml) => unesc([...xml.matchAll(/<t\b[^>]*>([\s\S]*?)<\/t>|<t\b[^>]*\/>/g)].map((m) => m[1] || '').join(''));
const colIndex = (ref) => { const m = /^([A-Z]+)/.exec(ref || ''); if (!m) return -1; let n = 0; for (const ch of m[1]) n = n * 26 + (ch.charCodeAt(0) - 64); return n - 1; };

function excelDate(n) {
  if (!Number.isFinite(n)) return '';
  const ms = Math.round((n - 25569) * 86400000);
  const d = new Date(ms);
  if (Number.isNaN(d.getTime())) return String(n);
  return d.toISOString().slice(0, 10);
}
// Built-in number formats that are dates.
const DATE_FMT = new Set([14, 15, 16, 17, 22, 27, 30, 36, 50, 57]);

export async function xlsxTables(bytes) {
  const zip = openZip(bytes);
  const wb = await zip.text('xl/workbook.xml');
  if (!wb) throw new Error('This Excel file has no workbook inside.');
  const rels = (await zip.text('xl/_rels/workbook.xml.rels')) || '';
  const relMap = new Map([...rels.matchAll(/<Relationship\b([^>]*)\/?>/g)].map((m) => [/Id="([^"]+)"/.exec(m[1])?.[1], /Target="([^"]+)"/.exec(m[1])?.[1]]));
  const ss = [];
  const ssXml = await zip.text('xl/sharedStrings.xml');
  if (ssXml) for (const m of ssXml.matchAll(/<si\b[^>]*>([\s\S]*?)<\/si>/g)) ss.push(textOf(m[1]));
  const styles = (await zip.text('xl/styles.xml')) || '';
  const custom = new Map([...styles.matchAll(/<numFmt\b[^>]*numFmtId="(\d+)"[^>]*formatCode="([^"]*)"/g)].map((m) => [+m[1], unesc(m[2])]));
  const xfsBlock = /<cellXfs\b[^>]*>([\s\S]*?)<\/cellXfs>/.exec(styles)?.[1] || '';
  const xfFmt = [...xfsBlock.matchAll(/<xf\b([^>]*)\/?>/g)].map((m) => +(/numFmtId="(\d+)"/.exec(m[1])?.[1] || 0));
  const isDateStyle = (s) => { const id = xfFmt[+s]; if (id == null) return false; if (DATE_FMT.has(id)) return true; const code = custom.get(id); return !!code && /[dmy]/i.test(code.replace(/\[[^\]]*\]|"[^"]*"/g, '')) && !/^[#0.,%\s]+$/.test(code); };
  const sheets = [...wb.matchAll(/<sheet\b([^>]*)\/?>/g)];
  const out = [];
  for (let i = 0; i < sheets.length; i++) {
    const attrs = sheets[i][1];
    const name = unesc(/name="([^"]*)"/.exec(attrs)?.[1] || 'Sheet' + (i + 1));
    const rid = /r:id="([^"]+)"/.exec(attrs)?.[1];
    let target = relMap.get(rid) || 'worksheets/sheet' + (i + 1) + '.xml';
    target = target.startsWith('/') ? target.slice(1) : 'xl/' + target.replace(/^\.\//, '');
    const xml = await zip.text(target);
    if (!xml) continue;
    const rows = [];
    for (const rm of xml.matchAll(/<row\b([^>]*)(?:\/>|>([\s\S]*?)<\/row>)/g)) {
      const row = [];
      for (const cm of (rm[2] || '').matchAll(/<c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g)) {
        const a = cm[1], body = cm[2] || '';
        const ci = colIndex(/r="([^"]+)"/.exec(a)?.[1]);
        const t = /t="([^"]+)"/.exec(a)?.[1] || 'n';
        const s = /s="(\d+)"/.exec(a)?.[1];
        const v = /<v\b[^>]*>([\s\S]*?)<\/v>/.exec(body)?.[1];
        let val = '';
        if (t === 's') val = ss[+(v || 0)] || '';
        else if (t === 'inlineStr') val = textOf(body);
        else if (t === 'b') val = v === '1' ? 'Yes' : 'No';
        else if (v != null) { val = unesc(v); if (t === 'n' && s != null && isDateStyle(s)) val = excelDate(+val); }
        const idx = ci >= 0 ? ci : row.length;
        while (row.length < idx) row.push('');
        row[idx] = String(val).trim();
      }
      rows.push(row);
    }
    out.push({ name, rows: rows.filter((r) => r.some((c) => c)) });
  }
  return out;
}

// ---- Old Excel .xls (BIFF8) ----
const rd16 = (b, o) => b[o] | (b[o + 1] << 8);
const rd32 = (b, o) => (b[o] | (b[o + 1] << 8) | (b[o + 2] << 16) | (b[o + 3] << 24)) >>> 0;
const rdf64 = (b, o) => new DataView(b.buffer, b.byteOffset + o, 8).getFloat64(0, true);

function rkValue(rk) {
  let v;
  if (rk & 2) v = rk >> 2; else { const buf = new ArrayBuffer(8); new DataView(buf).setUint32(4, rk & 0xfffffffc, true); v = new DataView(buf).getFloat64(0, true); }
  return rk & 1 ? v / 100 : v;
}

export function xlsTables(bytes) {
  const ole = openOle(bytes);
  const wb = ole.get('Workbook') || ole.get('Book');
  if (!wb) throw new Error('This .xls file has no workbook inside.');
  const recs = [];
  for (let p = 0; p + 4 <= wb.length;) { const id = rd16(wb, p), len = rd16(wb, p + 2); recs.push({ id, data: wb.subarray(p + 4, p + 4 + len), at: p }); p += 4 + len; }
  if (recs[0] && rd16(recs[0].data, 4) === 0x0005) throw new Error('This .xls file is from Excel 5/95. Save it as .xlsx and upload it again.');
  // Shared strings (SST), which may continue in CONTINUE records.
  const sst = [];
  const si = recs.findIndex((r) => r.id === 0x00fc);
  if (si >= 0) {
    const parts = [recs[si].data];
    for (let k = si + 1; k < recs.length && recs[k].id === 0x003c; k++) parts.push(recs[k].data);
    let pi = 0, off = 8;
    const need = (n) => { while (pi < parts.length && off + n > parts[pi].length) { pi++; off = pi > si && parts[pi - 1] ? 0 : 0; if (pi < parts.length && off >= parts[pi].length) continue; break; } };
    const total = rd32(parts[0], 4);
    for (let n = 0; n < total && pi < parts.length; n++) {
      if (off >= parts[pi].length) { pi++; off = 0; }
      if (pi >= parts.length) break;
      const cch = rd16(parts[pi], off); off += 2;
      let flags = parts[pi][off]; off += 1;
      let rich = 0, ext = 0;
      if (flags & 8) { rich = rd16(parts[pi], off); off += 2; }
      if (flags & 4) { ext = rd32(parts[pi], off); off += 4; }
      let s = ''; let left = cch;
      while (left > 0 && pi < parts.length) {
        const wide = flags & 1;
        const avail = Math.floor((parts[pi].length - off) / (wide ? 2 : 1));
        const take = Math.min(left, avail);
        for (let i = 0; i < take; i++) s += String.fromCharCode(wide ? rd16(parts[pi], off + i * 2) : parts[pi][off + i]);
        off += take * (wide ? 2 : 1); left -= take;
        if (left > 0) { pi++; off = 0; if (pi < parts.length) { flags = parts[pi][0]; off = 1; } }
      }
      let skip = rich * 4 + ext;
      while (skip > 0 && pi < parts.length) { const avail = parts[pi].length - off; const take = Math.min(skip, avail); off += take; skip -= take; if (skip > 0) { pi++; off = 0; } }
      sst.push(s);
    }
    void need;
  }
  const sheets = recs.filter((r) => r.id === 0x0085).map((r) => {
    const pos = rd32(r.data, 0); const cch = r.data[6]; const wide = r.data[7] & 1;
    let name = ''; for (let i = 0; i < cch; i++) name += String.fromCharCode(wide ? rd16(r.data, 8 + i * 2) : r.data[8 + i]);
    return { name, pos };
  });
  const formats = new Map();
  for (const r of recs) if (r.id === 0x041e) { const id = rd16(r.data, 0); const cch = r.data[2]; const wide = r.data[3] & 1; let s = ''; for (let i = 0; i < cch; i++) s += String.fromCharCode(wide ? rd16(r.data, 4 + i * 2) : r.data[4 + i]); formats.set(id, s); }
  const xfFmt = recs.filter((r) => r.id === 0x00e0).map((r) => rd16(r.data, 2));
  const isDateXf = (xf) => { const id = xfFmt[xf]; if (id == null) return false; if (DATE_FMT.has(id)) return true; const c = formats.get(id); return !!c && /[dmy]/i.test(c.replace(/\[[^\]]*\]|"[^"]*"/g, '')); };
  return sheets.map((sh, idx) => {
    const start = recs.findIndex((r) => r.at === sh.pos);
    const cells = new Map();
    const put = (r, c, v) => { if (!cells.has(r)) cells.set(r, new Map()); cells.get(r).set(c, v); };
    let pendingFormula = null;
    for (let k = start + 1; k >= 1 && k < recs.length; k++) {
      const { id, data } = recs[k];
      if (id === 0x000a) break;
      if (id === 0x00fd) put(rd16(data, 0), rd16(data, 2), sst[rd32(data, 6)] ?? '');
      else if (id === 0x0204) { const cch = rd16(data, 6); let s = ''; const wide = data[8] & 1; for (let i = 0; i < cch; i++) s += String.fromCharCode(wide ? rd16(data, 9 + i * 2) : data[9 + i]); put(rd16(data, 0), rd16(data, 2), s); }
      else if (id === 0x0203) { const v = rdf64(data, 6); put(rd16(data, 0), rd16(data, 2), isDateXf(rd16(data, 4)) ? excelDate(v) : String(v)); }
      else if (id === 0x027e) { const v = rkValue(rd32(data, 6)); put(rd16(data, 0), rd16(data, 2), isDateXf(rd16(data, 4)) ? excelDate(v) : String(v)); }
      else if (id === 0x00bd) { const r = rd16(data, 0), c0 = rd16(data, 2); const n = (data.length - 6) / 6; for (let i = 0; i < n; i++) { const v = rkValue(rd32(data, 4 + i * 6 + 2)); put(r, c0 + i, isDateXf(rd16(data, 4 + i * 6)) ? excelDate(v) : String(v)); } }
      else if (id === 0x0205) put(rd16(data, 0), rd16(data, 2), data[6] === 0 ? (data[7] ? 'Yes' : 'No') : '');
      else if (id === 0x0006) {
        const r = rd16(data, 0), c = rd16(data, 2);
        if (rd16(data, 12) === 0xffff && data[6] === 0) pendingFormula = [r, c];
        else if (rd16(data, 12) === 0xffff && data[6] === 1) put(r, c, data[8] ? 'Yes' : 'No');
        else { const v = rdf64(data, 6); put(r, c, isDateXf(rd16(data, 4)) ? excelDate(v) : String(v)); }
      } else if (id === 0x0207 && pendingFormula) { const cch = rd16(data, 0); const wide = data[2] & 1; let s = ''; for (let i = 0; i < cch; i++) s += String.fromCharCode(wide ? rd16(data, 3 + i * 2) : data[3 + i]); put(pendingFormula[0], pendingFormula[1], s); pendingFormula = null; }
    }
    void idx;
    const rows = [...cells.keys()].sort((a, b) => a - b).map((r) => { const m = cells.get(r); const max = Math.max(...m.keys()); return Array.from({ length: max + 1 }, (_, c) => String(m.get(c) ?? '').trim()); });
    return { name: sh.name, rows: rows.filter((r) => r.some((c) => c)) };
  });
}
