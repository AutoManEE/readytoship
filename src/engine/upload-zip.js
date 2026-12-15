// @ts-nocheck
// A small ZIP reader for files uploaded in the page (Excel .xlsx and Word .docx are ZIP files).
// Reads the central directory and inflates entries with the browser's own DecompressionStream (also in Node 18+).
// No network, no outside library.

const u16 = (b, o) => b[o] | (b[o + 1] << 8);
const u32 = (b, o) => (b[o] | (b[o + 1] << 8) | (b[o + 2] << 16) | (b[o + 3] << 24)) >>> 0;

export function isZip(bytes) { return bytes.length > 4 && bytes[0] === 0x50 && bytes[1] === 0x4b && (bytes[2] === 3 || bytes[2] === 5 || bytes[2] === 7); }
export function isOle(bytes) { return bytes.length > 8 && bytes[0] === 0xd0 && bytes[1] === 0xcf && bytes[2] === 0x11 && bytes[3] === 0xe0; }

async function inflateRaw(data) {
  const ds = new DecompressionStream('deflate-raw');
  const stream = new Blob([data]).stream().pipeThrough(ds);
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

/** Returns Map name -> () => Promise<Uint8Array>. */
export function openZip(bytes) {
  let eocd = -1;
  for (let i = bytes.length - 22; i >= Math.max(0, bytes.length - 65557); i--) if (u32(bytes, i) === 0x06054b50) { eocd = i; break; }
  if (eocd < 0) throw new Error('This file is damaged or is not a ZIP file.');
  const count = u16(bytes, eocd + 10);
  let p = u32(bytes, eocd + 16);
  const entries = new Map();
  const dec = new TextDecoder();
  for (let n = 0; n < count; n++) {
    if (u32(bytes, p) !== 0x02014b50) break;
    const method = u16(bytes, p + 10);
    const csize = u32(bytes, p + 20);
    const usize = u32(bytes, p + 24);
    const nameLen = u16(bytes, p + 28), extraLen = u16(bytes, p + 30), commentLen = u16(bytes, p + 32);
    const local = u32(bytes, p + 42);
    const name = dec.decode(bytes.subarray(p + 46, p + 46 + nameLen));
    entries.set(name, { method, csize, usize, local });
    p += 46 + nameLen + extraLen + commentLen;
  }
  return {
    names: [...entries.keys()],
    has: (name) => entries.has(name),
    async read(name) {
      const e = entries.get(name);
      if (!e) return null;
      const start = e.local + 30 + u16(bytes, e.local + 26) + u16(bytes, e.local + 28);
      const data = bytes.subarray(start, start + e.csize);
      if (e.method === 0) return data;
      if (e.method === 8) return inflateRaw(data);
      throw new Error('This file uses a compression method ReadyToShip cannot read.');
    },
    async text(name) { const d = await this.read(name); return d ? new TextDecoder().decode(d) : null; },
  };
}

/** Reads the streams of an OLE compound file (old Excel .xls) by name. */
export function openOle(bytes) {
  const sectorSize = 1 << u16(bytes, 30);
  const miniSize = 1 << u16(bytes, 32);
  const fatCount = u32(bytes, 44);
  const dirStart = u32(bytes, 48);
  const miniCutoff = u32(bytes, 56);
  const miniFatStart = u32(bytes, 60);
  const difatStart = u32(bytes, 68);
  const difatCount = u32(bytes, 72);
  const sector = (n) => bytes.subarray(512 + n * sectorSize, 512 + (n + 1) * sectorSize);
  const difat = [];
  for (let i = 0; i < 109; i++) difat.push(u32(bytes, 76 + i * 4));
  let d = difatStart;
  for (let k = 0; k < difatCount && d < 0xfffffffa; k++) { const s = sector(d); for (let i = 0; i < sectorSize / 4 - 1; i++) difat.push(u32(s, i * 4)); d = u32(s, sectorSize - 4); }
  const fat = [];
  for (let k = 0; k < fatCount; k++) { const s = sector(difat[k]); for (let i = 0; i < sectorSize / 4; i++) fat.push(u32(s, i * 4)); }
  const chain = (start, table) => { const out = []; let n = start; let guard = 0; while (n < 0xfffffffa && guard++ < 1e6) { out.push(n); n = table[n]; } return out; };
  const readChain = (start, size) => { const parts = chain(start, fat).map(sector); const all = new Uint8Array(parts.length * sectorSize); parts.forEach((x, i) => all.set(x.subarray(0, sectorSize), i * sectorSize)); return size == null ? all : all.subarray(0, size); };
  const dir = readChain(dirStart);
  const list = [];
  for (let o = 0; o + 128 <= dir.length; o += 128) {
    const nameLen = u16(dir, o + 64);
    if (!nameLen) continue;
    let name = '';
    for (let i = 0; i < nameLen - 2; i += 2) name += String.fromCharCode(u16(dir, o + i));
    list.push({ name, type: dir[o + 66], start: u32(dir, o + 116), size: u32(dir, o + 120) });
  }
  const root = list.find((x) => x.type === 5);
  const miniStream = root ? readChain(root.start, root.size) : new Uint8Array(0);
  const miniFatBytes = miniFatStart < 0xfffffffa ? readChain(miniFatStart) : new Uint8Array(0);
  const miniFat = [];
  for (let i = 0; i + 4 <= miniFatBytes.length; i += 4) miniFat.push(u32(miniFatBytes, i));
  const streams = new Map();
  for (const e of list) if (e.type === 2) {
    if (e.size < miniCutoff) {
      const parts = chain(e.start, miniFat).map((n) => miniStream.subarray(n * miniSize, (n + 1) * miniSize));
      const all = new Uint8Array(parts.length * miniSize); parts.forEach((x, i) => all.set(x, i * miniSize));
      streams.set(e.name, all.subarray(0, e.size));
    } else streams.set(e.name, readChain(e.start, e.size));
  }
  return { names: [...streams.keys()], get: (n) => streams.get(n) || null };
}
