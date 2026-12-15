// @ts-nocheck
// Text from documents: Word .docx, PDF, plain text and Markdown. Best-guess input for the task finder.
import { openZip, isZip } from './upload-zip.js';

const unesc = (s) => s.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&#x([0-9a-f]+);/gi, (_, h) => String.fromCodePoint(parseInt(h, 16))).replace(/&#(\d+);/g, (_, d) => String.fromCodePoint(+d)).replace(/&amp;/g, '&');

/** Word: paragraphs become lines; table rows become lines with cells joined by " | ". List items get a "- " or "1. " marker. */
export async function docxLines(bytes) {
  const zip = openZip(bytes);
  const xml = await zip.text('word/document.xml');
  if (!xml) throw new Error('This Word file has no document inside.');
  const body = /<w:body\b[^>]*>([\s\S]*)<\/w:body>/.exec(xml)?.[1] || xml;
  const lines = [];
  // Walk paragraphs in order, noting table cells.
  const tokens = body.matchAll(/<w:p\b[^>]*\/>|<w:p\b[^>]*>[\s\S]*?<\/w:p>|<w:tc\b[^>]*>|<\/w:tc>|<w:tr\b[^>]*>|<\/w:tr>/g);
  let row = null; let cell = null;
  for (const m of tokens) {
    const t = m[0];
    if (t.startsWith('<w:tr')) { row = []; continue; }
    if (t === '</w:tr>') { if (row && row.some((c) => c)) lines.push('| ' + row.join(' | ') + ' |'); row = null; continue; }
    if (t.startsWith('<w:tc')) { cell = []; continue; }
    if (t === '</w:tc>') { if (row) row.push((cell || []).join(' ').trim()); cell = null; continue; }
    let text = unesc([...t.matchAll(/<w:t\b[^>]*>([\s\S]*?)<\/w:t>|<w:tab\b[^>]*\/>|<w:br\b[^>]*\/>/g)].map((x) => (x[1] != null ? x[1] : ' ')).join('')).trim();
    if (!text) continue;
    const hm = /<w:pStyle w:val="Heading(\d)"/.exec(t);
    if (hm && !/^#/.test(text)) text = '#'.repeat(+hm[1]) + ' ' + text;
    if (/<w:pStyle w:val="(ListParagraph|ListNumber\d?|ListBullet\d?|Title)"/.test(t) && !/<w:pStyle w:val="Title"/.test(t) && !/^([-*•]|\d+[.)])\s/.test(text)) text = '- ' + text;
    else if (/<w:numPr>/.test(t) && !/^([-*•]|\d+[.)])\s/.test(text)) {
      const lvl = +(/<w:ilvl w:val="(\d+)"/.exec(t)?.[1] || 0);
      text = '  '.repeat(lvl) + '- ' + text;
    }
    if (cell) cell.push(text); else lines.push(text);
  }
  return lines;
}

// ---- PDF ----
async function inflate(data, raw = false) {
  const ds = new DecompressionStream(raw ? 'deflate-raw' : 'deflate');
  const stream = new Blob([data]).stream().pipeThrough(ds);
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

const latin1 = (b) => { let s = ''; for (let i = 0; i < b.length; i += 8192) s += String.fromCharCode(...b.subarray(i, i + 8192)); return s; };

/** ASCII85 (Adobe) decoding; returns null when the data is not valid ASCII85. */
export function ascii85(bytes) {
  let t = latin1(bytes).replace(/\s+/g, '');
  if (t.startsWith('<~')) t = t.slice(2);
  const e = t.indexOf('~>'); if (e >= 0) t = t.slice(0, e);
  const out = []; let group = [];
  for (const ch of t) {
    if (ch === 'z' && !group.length) { out.push(0, 0, 0, 0); continue; }
    const c = ch.charCodeAt(0) - 33; if (c < 0 || c > 84) return null;
    group.push(c);
    if (group.length === 5) { let v = 0; for (const g of group) v = v * 85 + g; out.push((v >>> 24) & 255, (v >>> 16) & 255, (v >>> 8) & 255, v & 255); group = []; }
  }
  if (group.length) { const k = group.length; while (group.length < 5) group.push(84); let v = 0; for (const g of group) v = v * 85 + g; const b = [(v >>> 24) & 255, (v >>> 16) & 255, (v >>> 8) & 255, v & 255]; out.push(...b.slice(0, k - 1)); }
  return Uint8Array.from(out);
}

function hexToBytes(h) { h = h.replace(/\s+/g, ''); if (h.length % 2) h += '0'; const out = new Uint8Array(h.length / 2); for (let i = 0; i < out.length; i++) out[i] = parseInt(h.substr(i * 2, 2), 16); return out; }

/** Reads a PDF literal string starting at s[i] === '('; returns [bytes, nextIndex]. */
function literal(s, i) {
  const out = []; let depth = 0;
  for (; i < s.length; i++) {
    const ch = s[i];
    if (ch === '\\') {
      const n = s[i + 1];
      if (/[0-7]/.test(n)) { let o = n; let k = 1; while (k < 3 && /[0-7]/.test(s[i + 1 + k])) { o += s[i + 1 + k]; k++; } out.push(parseInt(o, 8) & 255); i += k; continue; }
      const map = { n: 10, r: 13, t: 9, b: 8, f: 12 };
      if (n === '\n') { i++; continue; }
      if (n === '\r') { i += s[i + 2] === '\n' ? 2 : 1; continue; }
      out.push(map[n] != null ? map[n] : n.charCodeAt(0)); i++; continue;
    }
    if (ch === '(') { depth++; if (depth > 1) out.push(40); continue; }
    if (ch === ')') { depth--; if (depth === 0) return [Uint8Array.from(out), i + 1]; out.push(41); continue; }
    out.push(ch.charCodeAt(0) & 255);
  }
  return [Uint8Array.from(out), i];
}

function parseCMap(text) {
  const map = new Map(); let bytes = 1;
  for (const blk of text.matchAll(/begincodespacerange([\s\S]*?)endcodespacerange/g)) { const h = /<([0-9a-f]+)>/i.exec(blk[1]); if (h) bytes = Math.max(bytes, h[1].length / 2); }
  const utf16 = (h) => { let s = ''; for (let i = 0; i + 4 <= h.length; i += 4) s += String.fromCharCode(parseInt(h.substr(i, 4), 16)); return s || String.fromCharCode(parseInt(h, 16)); };
  for (const blk of text.matchAll(/beginbfchar([\s\S]*?)endbfchar/g)) for (const m of blk[1].matchAll(/<([0-9a-f]+)>\s*<([0-9a-f]*)>/gi)) { map.set(parseInt(m[1], 16), utf16(m[2])); bytes = Math.max(bytes, m[1].length / 2); }
  for (const blk of text.matchAll(/beginbfrange([\s\S]*?)endbfrange/g)) {
    for (const m of blk[1].matchAll(/<([0-9a-f]+)>\s*<([0-9a-f]+)>\s*(?:<([0-9a-f]+)>|\[([\s\S]*?)\])/gi)) {
      const a = parseInt(m[1], 16), b = parseInt(m[2], 16);
      bytes = Math.max(bytes, m[1].length / 2);
      if (m[3] != null) { const base = utf16(m[3]); for (let c = a; c <= b && c - a < 65536; c++) map.set(c, base.slice(0, -1) + String.fromCharCode(base.charCodeAt(base.length - 1) + (c - a))); }
      else { const arr = [...m[4].matchAll(/<([0-9a-f]*)>/gi)].map((x) => utf16(x[1])); for (let c = a; c <= b && c - a < arr.length; c++) map.set(c, arr[c - a]); }
    }
  }
  return { map, bytes };
}

function decodeShown(bytes, font) {
  if (font && font.cmap) {
    let s = ''; const w = font.cmap.bytes;
    for (let i = 0; i < bytes.length; i += w) { let c = 0; for (let k = 0; k < w; k++) c = (c << 8) | (bytes[i + k] || 0); s += font.cmap.map.get(c) ?? (w === 1 ? String.fromCharCode(c) : ''); }
    return s;
  }
  if (bytes.length >= 2 && bytes[0] === 0xfe && bytes[1] === 0xff) { let s = ''; for (let i = 2; i + 1 < bytes.length; i += 2) s += String.fromCharCode((bytes[i] << 8) | bytes[i + 1]); return s; }
  let s = ''; for (const b of bytes) s += b === 0x95 || b === 0x2022 ? '•' : String.fromCharCode(b);
  return s;
}

/** Pulls positioned text pieces out of one content stream. Follows the page transform (cm, q, Q) and the text matrix,
 *  so pages that flip the y axis (as browsers do when they print to PDF) still read top to bottom. */
const IDENT = [1, 0, 0, 1, 0, 0];
const mul = (m, n) => [m[0] * n[0] + m[1] * n[2], m[0] * n[1] + m[1] * n[3], m[2] * n[0] + m[3] * n[2], m[2] * n[1] + m[3] * n[3], m[4] * n[0] + m[5] * n[2] + n[4], m[4] * n[1] + m[5] * n[3] + n[5]];
export function contentPieces(src, fonts) {
  const pieces = [];
  let ctm = IDENT; const saved = [];
  let tm = IDENT, tlm = IDENT, lead = 0, font = null, size = 10;
  let i = 0; const stack = [];
  const n = src.length;
  // A Td that only moves right by about the width of the text just shown continues the same word (no space).
  let lastLen = -1, glue = false;
  const at = () => { const d = mul(tm, ctm); return { x: d[4], y: d[5], size: Math.max(0.5, size * Math.hypot(d[2], d[3])) }; };
  const advance = (w) => { tm = mul([1, 0, 0, 1, w, 0], tm); };
  const td = (tx, ty) => { glue = lastLen >= 0 && ty === 0 && tx > 0 && tx <= lastLen * size * 1.15; lastLen = -1; tlm = mul([1, 0, 0, 1, tx, ty], tlm); tm = tlm; };
  const show = (bytes) => { const t = decodeShown(bytes, font); if (t) { const p = at(); pieces.push({ x: p.x, y: p.y, text: t, size: p.size, ...(glue ? { glue: true } : {}) }); } glue = false; lastLen = t.length; advance(t.length * size * 0.5); };
  while (i < n) {
    const ch = src[i];
    if (/\s/.test(ch)) { i++; continue; }
    if (ch === '%') { while (i < n && src[i] !== '\n') i++; continue; }
    if (ch === '(') { const [b, j] = literal(src, i); { const top = stack[stack.length - 1]; if (top && top.arr) top.arr.push({ str: b }); else stack.push({ str: b }); } i = j; continue; }
    if (ch === '<' && src[i + 1] === '<') { let d = 0; const st = i; do { if (src[i] === '<' && src[i + 1] === '<') { d++; i += 2; } else if (src[i] === '>' && src[i + 1] === '>') { d--; i += 2; } else i++; } while (i < n && d > 0); stack.push({ dict: src.slice(st, i) }); continue; }
    if (ch === '<') { const e = src.indexOf('>', i); { const h = { str: hexToBytes(src.slice(i + 1, e < 0 ? n : e)) }; const top = stack[stack.length - 1]; if (top && top.arr) top.arr.push(h); else stack.push(h); } i = e < 0 ? n : e + 1; continue; }
    if (ch === '[') { stack.push({ arr: [] }); i++; continue; }
    if (ch === ']') { const a = stack.pop(); const top = stack[stack.length - 1]; if (top && top.arr) top.arr.push(a); else stack.push(a); i++; continue; }
    if (ch === '/') { let j = i + 1; while (j < n && !/[\s/[\]()<>]/.test(src[j])) j++; const top = stack[stack.length - 1]; const nm = src.slice(i + 1, j); if (top && top.arr) top.arr.push({ name: nm }); else stack.push({ name: nm }); i = j; continue; }
    let j = i; while (j < n && !/[\s/[\]()<>]/.test(src[j])) j++;
    if (j === i) { i++; continue; }
    const tok = src.slice(i, j); i = j;
    if (/^[+-]?(\d+\.?\d*|\.\d+)$/.test(tok)) { const top = stack[stack.length - 1]; if (top && top.arr) top.arr.push({ num: +tok }); else stack.push({ num: +tok }); continue; }
    const nums = stack.filter((x) => x && x.num != null).map((x) => x.num);
    const last = (k) => nums.slice(-k);
    switch (tok) {
      case 'q': saved.push(ctm); break;
      case 'Q': ctm = saved.pop() || IDENT; break;
      case 'cm': if (nums.length >= 6) ctm = mul(last(6), ctm); break;
      case 'BT': tm = tlm = IDENT; lastLen = -1; glue = false; break;
      case 'Tf': { const nm = [...stack].reverse().find((x) => x && x.name); font = nm ? fonts.get(nm.name) || null : null; size = nums[nums.length - 1] || size; break; }
      case 'Td': td(nums[nums.length - 2] || 0, nums[nums.length - 1] || 0); break;
      case 'TD': lead = -(nums[nums.length - 1] || 0); td(nums[nums.length - 2] || 0, nums[nums.length - 1] || 0); break;
      case 'TL': lead = nums[nums.length - 1] || 0; break;
      case 'Tm': if (nums.length >= 6) { tlm = tm = last(6); } break;
      case 'T*': td(0, -lead); break;
      case 'Tj': case "'": case '"': {
        if (tok !== 'Tj') td(0, -lead);
        const x = [...stack].reverse().find((y) => y && y.str); if (x) show(x.str); break;
      }
      case 'TJ': {
        // One TJ array is one run of text: join its parts, and add a space only for a wide gap.
        const a = [...stack].reverse().find((x) => x && x.arr);
        if (a) {
          const p = at(); let text = '';
          for (const el of a.arr) {
            if (!el) continue;
            if (el.str) { const t = decodeShown(el.str, font); text += t; advance(t.length * size * 0.5); }
            else if (el.num != null) { if (el.num < -150 && text && !/\s$/.test(text)) text += ' '; advance((-el.num / 1000) * size); }
          }
          if (text) pieces.push({ x: p.x, y: p.y, text, size: p.size });
        }
        break;
      }
      default: break;
    }
    if (!(stack.length && stack[stack.length - 1].arr)) stack.length = 0;
  }
  return pieces;
}

function piecesToLines(pieces) {
  const lines = [];
  const sorted = pieces.slice().sort((a, b) => b.y - a.y || a.x - b.x);
  let cur = null;
  for (const p of sorted) {
    if (!cur || Math.abs(cur.y - p.y) > Math.max(2, p.size * 0.4)) { cur = { y: p.y, items: [p] }; lines.push(cur); }
    else cur.items.push(p);
  }
  return lines.map((l) => {
    const items = l.items.sort((a, b) => a.x - b.x);
    let s = ''; let endX = null;
    for (const it of items) {
      if (it.glue) { /* same word, placed by its own move */ }
      else if (endX != null && it.x - endX > it.size * 1.2) s += ' | ';
      else if (endX != null && it.x - endX > it.size * 0.15 && !/\s$/.test(s) && !/^\s/.test(it.text)) s += ' ';
      s += it.text;
      endX = it.x + it.text.length * it.size * 0.5;
    }
    return s.replace(/[ \t]+/g, ' ').trim();
  }).filter(Boolean);
}

export async function pdfLines(bytes) {
  const src = latin1(bytes);
  if (!src.startsWith('%PDF')) throw new Error('This file is not a PDF.');
  if (/\/Encrypt\b/.test(src)) throw new Error('This PDF is password-protected. Save an unlocked copy and upload it again.');
  // Collect objects, including those inside object streams.
  const objs = new Map();
  for (const m of src.matchAll(/(\d+)\s+(\d+)\s+obj\b([\s\S]*?)endobj/g)) objs.set(+m[1], { body: m[3], at: m.index });
  const streamOf = (o) => {
    const sm = /stream\r?\n/.exec(o.body); if (!sm) return null;
    const start = o.at + (o.body.length - o.body.length) + 0;
    void start;
    const abs = src.indexOf(sm[0], o.at) + sm[0].length;
    const len = +(/\/Length\s+(\d+)/.exec(o.body)?.[1] ?? -1);
    let end = src.indexOf('endstream', abs);
    if (len >= 0 && abs + len <= src.length && /^\s*endstream/.test(src.slice(abs + len, abs + len + 12))) end = abs + len;
    let stop = end < 0 ? bytes.length : end;
    const lm = /\/Length\s+(\d+)\s+(\d+)\s+R/.exec(o.body.split('stream')[0]);
    if (lm && objs.has(+lm[1])) { const n = parseInt(objs.get(+lm[1]).body, 10); if (n >= 0 && abs + n <= bytes.length) stop = abs + n; }
    while (stop > abs && (bytes[stop - 1] === 10 || bytes[stop - 1] === 13 || bytes[stop - 1] === 32)) stop--;
    return { dict: o.body.slice(0, sm.index), data: bytes.subarray(abs, stop) };
  };
  // Stream filters in the order the PDF lists them (for example ASCII85 then Flate, as some PDF libraries write).
  const decoded = async (o) => {
    const s = streamOf(o); if (!s) return null;
    const fm = /\/Filter\s*(\[[^\]]*\]|\/[A-Za-z0-9]+)/.exec(s.dict);
    const filters = fm ? [...fm[1].matchAll(/\/([A-Za-z0-9]+)/g)].map((m) => m[1]) : [];
    let data = s.data;
    for (const f of filters) {
      if (f === 'FlateDecode' || f === 'Fl') { try { data = await inflate(data); } catch { try { data = await inflate(data, true); } catch { return null; } } }
      else if (f === 'ASCII85Decode' || f === 'A85') { data = ascii85(data); if (!data) return null; }
      else if (f === 'ASCIIHexDecode' || f === 'AHx') data = hexToBytes(latin1(data).replace(/>.*$/s, ''));
      else return null;
    }
    return data;
  };
  for (const [, o] of [...objs]) {
    if (!/\/ObjStm/.test(o.body)) continue;
    const d = await decoded(o); if (!d) continue;
    const t = latin1(d); const first = +(/\/First\s+(\d+)/.exec(o.body)?.[1] || 0); const cnt = +(/\/N\s+(\d+)/.exec(o.body)?.[1] || 0);
    const head = t.slice(0, first).trim().split(/\s+/).map(Number);
    for (let k = 0; k < cnt; k++) { const num = head[k * 2], off = head[k * 2 + 1]; const next = k + 1 < cnt ? head[k * 2 + 3] : t.length - first; if (!objs.has(num)) objs.set(num, { body: t.slice(first + off, first + next), at: -1, inner: true }); }
  }
  // Fonts: name -> cmap, gathered from every page's resources (fonts are matched by resource name).
  const fonts = new Map();
  for (const [, o] of objs) {
    if (!/\/Type\s*\/Font\b/.test(o.body) && !/\/Subtype\s*\/(Type1|TrueType|Type0)\b/.test(o.body)) continue;
    const tu = /\/ToUnicode\s+(\d+)\s+\d+\s+R/.exec(o.body);
    let cmap = null;
    if (tu && objs.get(+tu[1])) { const d = await decoded(objs.get(+tu[1])); if (d) cmap = parseCMap(latin1(d)); }
    o.font = { cmap, type0: /\/Type0/.test(o.body) };
  }
  // Map resource names to fonts by scanning /Font dictionaries.
  for (const [, o] of objs) {
    for (const fm of o.body.matchAll(/\/Font\s*<<([\s\S]*?)>>/g)) for (const e of fm[1].matchAll(/\/([^\s/]+)\s+(\d+)\s+\d+\s+R/g)) { const f = objs.get(+e[2]); if (f && f.font) fonts.set(e[1], f.font); }
    for (const fm of o.body.matchAll(/\/Font\s+(\d+)\s+\d+\s+R/g)) { const fd = objs.get(+fm[1]); if (fd) for (const e of fd.body.matchAll(/\/([^\s/]+)\s+(\d+)\s+\d+\s+R/g)) { const f = objs.get(+e[2]); if (f && f.font) fonts.set(e[1], f.font); } }
  }
  // Pages in order.
  const pages = [...objs.values()].filter((o) => /\/Type\s*\/Page\b/.test(o.body) && !/\/Type\s*\/Pages\b/.test(o.body));
  const lines = [];
  let sawText = false;
  for (const pg of pages.length ? pages : [...objs.values()].filter((o) => streamOf(o))) {
    const refs = [];
    const cm = /\/Contents\s+(\d+)\s+\d+\s+R/.exec(pg.body);
    if (cm) refs.push(+cm[1]);
    const ca = /\/Contents\s*\[([\s\S]*?)\]/.exec(pg.body);
    if (ca) for (const r of ca[1].matchAll(/(\d+)\s+\d+\s+R/g)) refs.push(+r[1]);
    if (!pages.length) refs.push(null);
    const pieces = [];
    for (const r of refs) {
      const o = r == null ? pg : objs.get(r); if (!o || o.inner) continue;
      const d = await decoded(o); if (!d) continue;
      pieces.push(...contentPieces(latin1(d), fonts));
    }
    const ls = piecesToLines(pieces);
    if (ls.length) sawText = true;
    lines.push(...ls);
  }
  if (!sawText) throw new Error('No text could be read from this PDF. It may be a scan (a picture of text). Upload a PDF with real text, or a Word, Excel or text file.');
  return lines;
}
