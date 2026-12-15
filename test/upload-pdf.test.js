import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { deflateSync } from 'node:zlib';
import { pdfLines } from '../src/engine/upload-docs.js';
import { readUpload } from '../src/engine/upload.js';

const DIR = new URL('./fixtures/upload/', import.meta.url);
const LIST = ['1. Buy the domain', '2. Build the site', '3. Write the docs', '4. Ship it'];

function a85(bytes) {
  let out = '';
  for (let i = 0; i < bytes.length; i += 4) {
    const chunk = [...bytes.subarray(i, i + 4)]; const n = chunk.length; while (chunk.length < 4) chunk.push(0);
    let v = ((chunk[0] << 24) >>> 0) + (chunk[1] << 16) + (chunk[2] << 8) + chunk[3];
    if (v === 0 && n === 4) { out += 'z'; continue; }
    const d = []; for (let k = 0; k < 5; k++) { d.unshift(String.fromCharCode((v % 85) + 33)); v = Math.floor(v / 85); }
    out += d.join('').slice(0, n + 1);
  }
  return out + '~>';
}
/** A small text PDF whose page stream is ASCII85 then Flate encoded (the way some PDF libraries write them). */
function libraryPdf() {
  const content = 'BT /F1 12 Tf 72 720 Td (Launch plan) Tj 0 -20 Td (1. Buy the domain) Tj 0 -16 Td (2. Build the site) Tj 0 -16 Td (3. Write the docs) Tj 0 -16 Td (4. Ship it) Tj ET';
  const data = a85(deflateSync(Buffer.from(content, 'latin1')));
  const objs = ['<< /Type /Catalog /Pages 2 0 R >>', '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>',
    '<< /Length ' + data.length + ' /Filter [ /ASCII85Decode /FlateDecode ] >>\nstream\n' + data + '\nendstream',
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>'];
  let pdf = '%PDF-1.4\n';
  objs.forEach((o, i) => { pdf += (i + 1) + ' 0 obj\n' + o + '\nendobj\n'; });
  pdf += 'trailer << /Root 1 0 R >>\n%%EOF';
  return new Uint8Array(Buffer.from(pdf, 'latin1'));
}

test('PDF: a text PDF with ASCII85 + Flate streams is read as text, not rejected as a scan', async () => {
  assert.deepEqual(await pdfLines(libraryPdf()), ['Launch plan', ...LIST]);
});

test('PDF: a browser-printed numbered list keeps its order (top to bottom) and its words whole', async () => {
  const lines = await pdfLines(new Uint8Array(readFileSync(new URL('browser-numbered-list.pdf', DIR))));
  assert.deepEqual(lines, ['Launch plan', ...LIST]);
  const r = await readUpload('browser-numbered-list.pdf', new Uint8Array(readFileSync(new URL('browser-numbered-list.pdf', DIR))));
  assert.deepEqual(r.tasks.map((t) => t.title), ['Buy the domain', 'Build the site', 'Write the docs', 'Ship it']);
});
