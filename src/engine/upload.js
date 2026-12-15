// @ts-nocheck
// UPLOAD: turns a file the user picks (Excel, CSV, PDF, Word, text, Microsoft Project XML, Jira export, JSON)
// into tasks, then into Jira-shaped issues, so the SAME engine (assessRelease, codes, best path) builds the 7-step gauge
// as a PREVIEW project. Everything runs in the page. Nothing is sent anywhere and nothing is written to Jira.
import { assessRelease } from './assess.js';
import { getRules } from './rules.js';
import { buildReleaseView } from './view.js';
import { isZip, isOle, openZip } from './upload-zip.js';
import { csvTables, xlsxTables, xlsTables, decodeText, parseCsv } from './upload-sheets.js';
import { docxLines, pdfLines } from './upload-docs.js';

export const MAX_UPLOAD_BYTES = 5 * 1024 * 1024;
/** The most tasks one file may hold. Bigger files get a clear message instead of a slow page. */
export const MAX_TASKS = 5000;
export const ACCEPT = '.xlsx,.xls,.csv,.tsv,.pdf,.docx,.txt,.md,.markdown,.xml,.mpp,.json';
export const SUPPORTED_TEXT = 'Excel (.xlsx, .xls), CSV, PDF, Word (.docx), text (.txt, .md), Microsoft Project XML (.xml) and Jira exports (CSV or JSON).';

export class UploadError extends Error {}

const extOf = (name) => (/\.([a-z0-9]+)$/i.exec(name || '')?.[1] || '').toLowerCase();
const baseName = (name) => String(name || 'Upload').replace(/\.[a-z0-9]+$/i, '').replace(/[_-]+/g, ' ').trim() || 'Upload';

// ---------- Column matching ----------
const norm = (h) => String(h || '').toLowerCase().replace(/[^a-z0-9%#]+/g, ' ').trim();
const FIELDS = [
  ['id', ['id', 'key', 'issue key', 'task id', 'uid', 'unique id', 'no', 'number', '#', 'item', 'ref', 'wbs', 'task no', 'issue id', 'code']],
  ['title', ['summary', 'task', 'task name', 'name', 'title', 'subject', 'activity', 'work item', 'item name', 'to do']],
  ['status', ['status', 'state', 'stage', 'progress status', '% complete', '% complete', 'percent complete', 'complete', 'done', 'progress', 'status category']],
  ['owner', ['assignee', 'owner', 'assigned to', 'resource names', 'resources', 'responsible', 'who', 'person']],
  ['due', ['due date', 'due', 'deadline', 'finish', 'end', 'end date', 'target date', 'finish date']],
  ['priority', ['priority', 'importance']],
  ['deps', ['blocked by', 'depends on', 'dependencies', 'predecessors', 'prerequisite', 'prerequisites', 'needs', 'after', 'dependency', 'blocked by links', 'inward issue link blocks', 'inward issue link is blocked by', 'requires', 'waiting on', 'depends']],
  ['blocks', ['blocks', 'outward issue link blocks', 'successors']],
  ['parent', ['parent', 'epic', 'epic link', 'parent summary', 'group', 'milestone', 'deliverable', 'feature', 'phase', 'parent key', 'epic name']],
  ['ac', ['acceptance criteria', 'acceptance criterion', 'acceptance', 'ac', 'a c', 'criteria', 'definition of done', 'dod', 'done when', 'success criteria', 'acceptance test', 'acceptance tests']],
  ['description', ['description', 'details', 'notes']],
  ['type', ['issue type', 'type', 'issuetype']],
  ['fix', ['fix version', 'fix versions']],
];
const FUZZY = { ac: /\b(acceptance|criteria|definition of done)\b/, title: /\b(summary|task|name|title|subject|activity)\b/, status: /\b(status|state|complete|progress|done)\b/, owner: /\b(assignee|owner|assigned|resource)/, due: /\b(due|deadline|finish|end)\b/, deps: /\b(blocked by|depends|predecessor|prerequisite)/, id: /^(id|key|uid|no)\b|\bkey$/ };

function mapHeader(row) {
  const map = {}; const used = new Set();
  const hs = row.map(norm);
  for (const [field, names] of FIELDS) {
    const i = hs.findIndex((h, k) => !used.has(k) && names.includes(h));
    if (i >= 0) { map[field] = i; used.add(i); }
  }
  // Simple column-matching fallback: loose header words.
  for (const [field] of FIELDS) if (map[field] == null && FUZZY[field]) {
    const i = hs.findIndex((h, k) => !used.has(k) && FUZZY[field].test(h));
    if (i >= 0) { map[field] = i; used.add(i); }
  }
  if (map.title == null && map.description != null && !hs.includes('description')) { /* keep */ }
  return map;
}

const headerScore = (m) => (m.title != null ? 2 : 0) + Object.keys(m).length;

function findHeader(rows) {
  let best = null;
  for (let i = 0; i < Math.min(rows.length, 15); i++) {
    const m = mapHeader(rows[i]);
    const s = headerScore(m);
    if (m.title != null && (!best || s > best.s)) best = { i, m, s };
  }
  return best;
}

const STATUS_MAP = [
  [/\b(done|closed|complete[d]?|resolved|finished|shipped|released|yes|true|100 ?%)\b/i, 'done'],
  [/\b(in progress|in review|doing|started|wip|review|testing|qa|active|underway)\b/i, 'prog'],
];
export function statusKey(v) {
  const s = String(v ?? '').trim();
  if (!s) return 'open';
  if (/^\d+(\.\d+)?\s*%?$/.test(s)) { const n = parseFloat(s); const pct = /%/.test(s) || n > 1 ? n : n * 100; return pct >= 100 ? 'done' : pct > 0 ? 'prog' : 'open'; }
  for (const [re, k] of STATUS_MAP) if (re.test(s)) return k;
  return 'open';
}

const splitList = (v) => String(v ?? '').split(/\s*[,;|]\s*|\s*\n\s*/).map((x) => x.trim()).filter(Boolean);
// Microsoft Project predecessors: "3", "3FS+1d", "4SS".
const predId = (v) => (/^\s*(\d+|[A-Za-z][A-Za-z0-9]*-\d+)/.exec(v) || [])[1] || v.trim();

function tableTasks(rows) {
  const h = findHeader(rows);
  if (!h) return null;
  const m = h.m;
  const cell = (r, f) => (m[f] != null ? String(r[m[f]] ?? '').trim() : '');
  // Several group-like columns can exist (Epic Link, Parent summary). Use the first one on the row that has a value.
  const groupNames = FIELDS.find(([f]) => f === 'parent')[1];
  const groupCols = rows[h.i].map((x, i) => [norm(x), i]).filter(([n]) => groupNames.includes(n)).map(([, i]) => i);
  const groupOf = (r) => { for (const i of groupCols) { const v = String(r[i] ?? '').trim(); if (v) return v; } return cell(r, 'parent'); };
  const tasks = [];
  for (let i = h.i + 1; i < rows.length; i++) {
    const r = rows[i];
    const title = cell(r, 'title');
    if (!title) continue;
    const t = {
      id: cell(r, 'id') || String(tasks.length + 1), title, status: cell(r, 'status'), owner: cell(r, 'owner'), due: cell(r, 'due'),
      priority: cell(r, 'priority'), deps: [], parent: groupOf(r), description: m.description !== m.title ? cell(r, 'description') : '', type: cell(r, 'type'),
    };
    t.fix = cell(r, 'fix');
    t.ac = cell(r, 'ac');
    t.deps = splitList(cell(r, 'deps')).map(predId);
    if (m.blocks != null) for (const b of splitList(cell(r, 'blocks'))) t.blocks = [...(t.blocks || []), predId(b)];
    // Jira CSV can repeat link columns; gather every column with the same link header.
    tasks.push(t);
  }
  return { tasks, columns: Object.fromEntries(Object.entries(m).map(([f, i]) => [f, rows[h.i][i]])) };
}

/** Jira CSV repeats "Inward issue link (Blocks)" columns; merge the repeats before mapping. */
function mergeRepeatedLinks(rows, headerIdx) {
  const head = rows[headerIdx];
  const groups = new Map();
  head.forEach((hname, i) => { const n = norm(hname); if (/issue link/.test(n)) { if (!groups.has(n)) groups.set(n, []); groups.get(n).push(i); } });
  if (![...groups.values()].some((g) => g.length > 1)) return rows;
  const drop = new Set();
  for (const g of groups.values()) for (const i of g.slice(1)) drop.add(i);
  return rows.map((r, ri) => {
    const out = r.filter((_, i) => !drop.has(i));
    if (ri === headerIdx) return out;
    for (const g of groups.values()) {
      if (g.length < 2) continue;
      const at = g[0] - [...drop].filter((d) => d < g[0]).length;
      out[at] = g.map((i) => r[i]).filter(Boolean).join(', ');
    }
    return out;
  });
}

// ---------- Text (best guess) ----------
const BULLET = /^\s*(?:[-*•▪◦‣·–]\s+|\(?(\d+|[A-Za-z])[.)]\s+|\[( |x|X)\]\s+|☐\s*|☑\s*|✓\s*)/;
const KEYRE = /\b([A-Z][A-Z0-9]{1,9}-\d+)\b/;

function statusFromText(s) {
  const m = /\[(?:status:\s*)?(done|complete[d]?|closed|in progress|doing|wip|to ?do|open|not started)\]|\((done|complete[d]?|in progress|to ?do|not started)\)|\bstatus:\s*([a-z ]+?)(?:\s*[|,;]|$)/i.exec(s);
  if (m) return m[1] || m[2] || m[3];
  if (/^\s*(?:[-*•]\s*)?\[x\]/i.test(s) || /^\s*[☑✓]/.test(s)) return 'done';
  if (/^\s*(?:[-*•]\s*)?\[ \]/.test(s) || /^\s*☐/.test(s)) return 'open';
  return '';
}

/** Best guess: one task per bullet, numbered line, table row or "Key: summary" line. */
export function textTasks(lines) {
  const tasks = [];
  let title = '';
  const push = (raw, extra = {}) => {
    let s = raw.trim();
    const st = statusFromText(s);
    const deps = [];
    const dm = /\(?\b(?:depends on|blocked by|after|needs|requires)\s*:?\s*([A-Za-z0-9#.,\s-]+?)\)?\s*(?:[|.;]|$)/i.exec(s);
    if (dm) { deps.push(...splitList(dm[1].replace(/\band\b/gi, ',')).map((x) => x.replace(/^#/, '')).filter((x) => /^[A-Za-z0-9-]+$/.test(x)).map(predId)); s = s.replace(dm[0], ' '); }
    let id = '';
    const km = KEYRE.exec(s);
    if (km) { id = km[1]; s = s.replace(km[0], ' '); }
    const numM = /^\s*(?:\(?(\d+)[.)])\s+/.exec(raw);
    if (!id && numM) id = numM[1];
    s = s.replace(/^\s*(?:[-*•▪◦‣·–]\s+|\(?(\d+|[A-Za-z])[.)]\s+|\[(?: |x|X)\]\s*|☐\s*|☑\s*|✓\s*)/, '');
    s = s.replace(/\[(?:status:\s*)?[^\]]*\]|\((?:done|complete[d]?|in progress|to ?do|not started)\)|\bstatus:\s*[a-z ]+/gi, ' ');
    const due = /\b(?:due|by|deadline)\s*:?\s*((?:\d{4}-\d{2}-\d{2})|(?:[A-Z][a-z]{2,8}\.? \d{1,2}(?:,? \d{4})?)|(?:\d{1,2}\/\d{1,2}(?:\/\d{2,4})?))/i.exec(s);
    if (due) s = s.replace(due[0], ' ');
    const owner = /\b(?:owner|assignee|assigned to)\s*:\s*([^|,;]+)/i.exec(s);
    if (owner) s = s.replace(owner[0], ' ');
    s = s.replace(/\s*\|\s*/g, ' ').replace(/\s{2,}/g, ' ').replace(/^[\s:–-]+|[\s,;:|-]+$/g, '').trim();
    if (!s || s.length < 2) return;
    tasks.push({ id: id || String(tasks.length + 1), title: s, status: st, owner: owner ? owner[1].trim() : '', due: due ? due[1] : '', priority: '', deps, parent: group, description: '', ...extra });
  };
  // Pipe tables (Markdown, Word tables, PDF tables): use the header when there is one.
  const tableLines = lines.filter((l) => /^\s*\|.*\|/.test(l));
  if (tableLines.length >= 2) {
    const rows = tableLines.filter((l) => !/^\s*\|[\s:|-]+\|\s*$/.test(l)).map((l) => l.trim().replace(/^\||\|$/g, '').split('|').map((c) => c.trim()));
    const t = tableTasks(rows);
    if (t && t.tasks.length) { const h = lines.find((l) => /^\s*#\s+/.test(l)); return { tasks: t.tasks, title: h ? h.replace(/^\s*#+\s*/, '').trim() : title }; }
  }
  // Headings that group tasks: a "##" heading, or any heading after the title. Tasks under it belong to that deliverable.
  let group = '';
  const heads = lines.filter((l) => /^\s*#{1,6}\s+\S/.test(l));
  const useHeads = heads.length >= 2 || heads.some((l) => /^\s*#{2,6}\s/.test(l));
  for (let i = 0; i < lines.length; i++) {
    const l = lines[i];
    const hd = /^\s*(#{1,6})\s+(.*\S)\s*$/.exec(l);
    if (hd && useHeads) { const h = hd[2].trim(); if (hd[1].length > 1 || (title && h !== title)) group = h; }
    if (!title && i < 3 && /^\s*#\s+/.test(l)) title = l.replace(/^\s*#+\s*/, '').trim();
    if (!title && i < 3 && !BULLET.test(l) && !/\|/.test(l) && lines.some((x) => BULLET.test(x))) title = l.trim();
    const md = /^#{1,6}\s+(.*)/.exec(l);
    if (md) { if (!BULLET.test(md[1])) continue; }
    if (BULLET.test(l) || KEYRE.test(l) && /^[\s\-*•]*[A-Z][A-Z0-9]{1,9}-\d+[:\s]/.test(l)) push(l.replace(/^#+\s*/, ''));
  }
  if (!tasks.length) {
    // Last fallback: short plain lines, skipping headings and long paragraphs.
    for (const l of lines.slice(title ? 1 : 0)) { const s = l.trim(); if (s.length >= 3 && s.length <= 120 && !/[.!?]$/.test(s) && !/^#/.test(s)) push(s); }
  }
  return { tasks, title };
}

// ---------- JSON ----------
function jsonTables(data) {
  const pick = (o) => {
    for (const k of ['issues', 'tasks', 'items', 'rows', 'data', 'values', 'records']) if (Array.isArray(o?.[k])) return o[k];
    return null;
  };
  let arr = Array.isArray(data) ? data : pick(data);
  if (!arr && data && typeof data === 'object') { const v = Object.values(data).find((x) => Array.isArray(x) || (x && pick(x))); arr = Array.isArray(v) ? v : v ? pick(v) : null; }
  if (!arr) throw new UploadError('No list of tasks or issues was found in this JSON file.');
  const name = (!Array.isArray(data) && (data.name || data.project?.name || data.title)) || '';
  if (arr.length && Array.isArray(arr[0])) return { tables: [{ name: 'JSON', rows: arr.map((r) => r.map((c) => String(c ?? ''))) }], name, jira: false };
  const jira = arr.some((x) => x && x.fields && (x.key || x.id));
  const flat = (x) => {
    if (jira) {
      const f = x.fields || {};
      const deps = (f.issuelinks || []).filter((l) => l.inwardIssue && /block/i.test(l.type?.name || 'Blocks')).map((l) => l.inwardIssue.key);
      const blocks = (f.issuelinks || []).filter((l) => l.outwardIssue && /block/i.test(l.type?.name || 'Blocks')).map((l) => l.outwardIssue.key);
      return { id: x.key || String(x.id), title: f.summary || '', status: f.status?.name || '', owner: f.assignee?.displayName || '', due: f.duedate || '', priority: f.priority?.name || '', deps, blocks, parent: f.parent?.fields?.summary || f.parent?.key || f.epic?.name || f.epic?.summary || '', description: '', type: f.issuetype?.name || '', fixVersion: f.fixVersions?.[0]?.name || '', fix: (f.fixVersions || []).map((v) => v.name).join(', ') };
    }
    const o = {};
    for (const [k, v] of Object.entries(x || {})) o[norm(String(k).replace(/([a-z])([A-Z])/g, '$1 $2'))] = Array.isArray(v) ? v.map((y) => (y && typeof y === 'object' ? (y.key || y.id || y.name || '') : y)).join(', ') : v && typeof v === 'object' ? (v.name || v.displayName || v.value || v.key || '') : v;
    return o;
  };
  const objs = arr.map(flat);
  const keys = [...new Set(objs.flatMap((o) => Object.keys(o)))];
  if (jira) return { jira: true, name: objs.find((o) => o.fixVersion)?.fixVersion || name, tasks: objs.filter((o) => o.title).map((o) => ({ ...o, deps: o.deps || [], priority: o.priority || '' })) };
  const rows = [keys, ...objs.map((o) => keys.map((k) => (Array.isArray(o[k]) ? o[k].join(', ') : String(o[k] ?? ''))))];
  // Keep arrays for deps: handled by splitList on joined strings.
  return { tables: [{ name: 'JSON', rows }], name, jira: false };
}

// ---------- Microsoft Project XML ----------
function xmlText(s) { return s.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, '&'); }
const tag = (xml, t) => { const m = new RegExp('<' + t + '(?:\\s[^>]*)?>([\\s\\S]*?)</' + t + '>').exec(xml); return m ? xmlText(m[1].trim()) : ''; };

function projectXml(xml) {
  const name = tag(xml.slice(0, 4000), 'Title') || tag(xml.slice(0, 4000), 'Name');
  const tasks = [];
  const outlineToUid = new Map();
  const blocks = [...xml.matchAll(/<Task(?:\s[^>]*)?>([\s\S]*?)<\/Task>/g)].map((m) => m[1]);
  for (const b of blocks) {
    const uid = tag(b, 'UID'); const nm = tag(b, 'Name');
    if (!nm || uid === '0' || tag(b, 'IsNull') === '1') continue;
    const summary = tag(b, 'Summary') === '1';
    const outline = tag(b, 'OutlineNumber');
    if (outline) outlineToUid.set(outline, uid);
    const pct = tag(b, 'PercentComplete');
    const preds = [...b.matchAll(/<PredecessorLink(?:\s[^>]*)?>([\s\S]*?)<\/PredecessorLink>/g)].map((m) => tag(m[1], 'PredecessorUID')).filter(Boolean);
    tasks.push({ id: uid || String(tasks.length + 1), title: nm, status: pct, owner: '', due: (tag(b, 'Finish') || '').slice(0, 10), priority: '', deps: preds, parent: '', outline, summary, description: '', type: summary ? 'Summary' : '' });
  }
  // Summary tasks are groups (deliverables): their children serve them.
  const summaries = new Map(tasks.filter((t) => t.summary).map((t) => [t.id, t.title]));
  for (const t of tasks) {
    const parts = (t.outline || '').split('.');
    for (let k = parts.length - 1; k > 0; k--) { const p = outlineToUid.get(parts.slice(0, k).join('.')); if (p && summaries.has(p)) { t.parent = summaries.get(p); break; } }
  }
  return { tasks: tasks.filter((t) => !t.summary), name };
}

// ---------- Main entry ----------
/**
 * Reads one uploaded file. Returns { format, kind: 'exact' | 'guess', name, tasks, notes }.
 * kind 'guess' (PDF, Word, plain text) means the page shows the CHECK step before scoring.
 */
export async function readUpload(fileName, input) {
  const r = await readUploadRaw(fileName, input);
  if (r.tasks.length > MAX_TASKS) throw new UploadError('This file has ' + r.tasks.length.toLocaleString('en-US') + ' tasks. ReadyToShip reads up to ' + MAX_TASKS.toLocaleString('en-US') + ' tasks per file. Split it into smaller files and upload one at a time.');
  return r;
}

async function readUploadRaw(fileName, input) {
  const bytes = input instanceof Uint8Array ? input : new Uint8Array(input);
  const ext = extOf(fileName);
  if (!bytes.length) throw new UploadError('This file is empty.');
  if (bytes.length > MAX_UPLOAD_BYTES) throw new UploadError('This file is bigger than 5 MB. Split it or export a smaller file.');
  const notes = [];
  const name = baseName(fileName);
  const head = decodeText(bytes.subarray(0, 2000)).trimStart();
  if (ext === 'mpp' || (isOle(bytes) && ext !== 'xls')) {
    if (ext === 'mpp' || oleIsProject(bytes)) throw new UploadError('Microsoft Project .mpp files cannot be read here. In Microsoft Project, choose File > Save As and pick XML, then upload the .xml file.');
  }
  if (ext === 'doc') throw new UploadError('Old Word .doc files cannot be read here. Save it as .docx and upload it again.');
  // Spreadsheets and CSV
  if (isZip(bytes)) {
    const zip = openZip(bytes);
    if (zip.has('xl/workbook.xml') || ext === 'xlsx') return fromTables(await xlsxTables(bytes), 'Excel (.xlsx)', name, notes);
    if (zip.has('word/document.xml') || ext === 'docx') return guess(await docxLines(bytes), 'Word (.docx)', name, notes);
    throw new UploadError('This ZIP-style file is not an Excel or Word file. ' + 'Supported: ' + SUPPORTED_TEXT);
  }
  if (isOle(bytes)) {
    if (ext === 'xls' || openOleHasWorkbook(bytes)) return fromTables(xlsTables(bytes), 'Excel (.xls)', name, notes);
    throw new UploadError('This file type cannot be read here. Supported: ' + SUPPORTED_TEXT);
  }
  if (head.startsWith('%PDF') || ext === 'pdf') return guess(await pdfLines(bytes), 'PDF', name, notes);
  if (head.startsWith('<')) {
    if (/<Project[\s>]/.test(head) && /schemas\.microsoft\.com\/project|<Tasks>/.test(decodeText(bytes))) { const p = projectXml(decodeText(bytes)); return exact(p.tasks, 'Microsoft Project XML', p.name || name, notes); }
    if (/<rss|<feed/.test(head)) return rssTasks(decodeText(bytes), name, notes);
    throw new UploadError('This XML file is not a Microsoft Project XML file. In Microsoft Project, choose File > Save As and pick XML.');
  }
  if (head.startsWith('{') || head.startsWith('[')) {
    let data; try { data = JSON.parse(decodeText(bytes)); } catch { throw new UploadError('This JSON file is not valid JSON.'); }
    const j = jsonTables(data);
    if (j.jira) { fillFixVersions(j.tasks, 'Jira JSON export'); return exact(j.tasks, 'Jira JSON export', j.name || name, notes); }
    return fromTables(j.tables, 'JSON', j.name || name, notes);
  }
  if (ext === 'csv' || ext === 'tsv' || (['', 'txt'].includes(ext) && looksLikeCsv(decodeText(bytes)))) {
    const tables = csvTables(bytes);
    const isJira = tables[0].rows.slice(0, 5).some((r) => r.map(norm).includes('issue key'));
    return fromTables(tables, isJira ? 'Jira CSV export' : 'CSV', name, notes);
  }
  if (['txt', 'md', 'markdown', ''].includes(ext)) return guess(decodeText(bytes).split(/\r?\n/), ext === 'md' || ext === 'markdown' ? 'Markdown' : 'Text', name, notes);
  throw new UploadError('This file type (.' + ext + ') is not supported. Supported: ' + SUPPORTED_TEXT);
}

function openOleHasWorkbook(bytes) { try { return false; } catch { return false; } }
function oleIsProject(bytes) { const s = decodeText(bytes.subarray(0, Math.min(bytes.length, 200000))); return /Microsoft Project|MSProject/.test(s) || /\u0000M\u0000S\u0000P/.test(s); }
function looksLikeCsv(text) { const lines = text.split(/\r?\n/).filter((l) => l.trim()).slice(0, 5); return lines.length > 1 && lines.every((l) => /[,;\t]/.test(l)) && !!findHeader(parseCsv(text)); }

function rssTasks(xml, name, notes) {
  const tasks = [...xml.matchAll(/<item>([\s\S]*?)<\/item>/g)].map((m) => {
    const b = m[1]; const t = xmlText(tag(b, 'title')).replace(/<!\[CDATA\[|\]\]>/g, '');
    const km = /^\[([A-Z][A-Z0-9]*-\d+)\]\s*(.*)$/.exec(t);
    return { id: km ? km[1] : tag(b, 'key') || '', title: km ? km[2] : t, status: xmlText(tag(b, 'status')), owner: xmlText(tag(b, 'assignee')), due: tag(b, 'due'), priority: xmlText(tag(b, 'priority')), deps: [], parent: '', description: '' };
  });
  return exact(tasks, 'Jira XML export', name, notes);
}

function fromTables(tables, format, name, notes) {
  const usable = tables.filter((t) => t.rows.length);
  for (const t of usable) {
    const hi = t.rows.findIndex((r, i) => i < 15 && mapHeader(r).title != null);
    const rows = hi >= 0 ? mergeRepeatedLinks(t.rows, hi) : t.rows;
    const res = tableTasks(rows);
    if (res && res.tasks.length) {
      if (usable.length > 1) notes.push('Used the sheet "' + t.name + '".');
      notes.push('Columns matched: ' + Object.entries(res.columns).map(([f, h]) => h + ' = ' + ({ id: 'ID', title: 'Task', status: 'Status', owner: 'Owner', due: 'Due', priority: 'Priority', deps: 'Needs first', blocks: 'Blocks', parent: 'Group', description: 'Details', type: 'Type', ac: 'Acceptance criteria' }[f] || f)).join(', ') + '.');
      fillFixVersions(res.tasks, format);
      return exact(res.tasks, format, name, notes);
    }
  }
  // No header found: if the first column looks like text titles, use it.
  const t = usable[0];
  if (t) {
    const col = t.rows[0].length > 1 && t.rows.every((r) => !r[0] || r[0].length <= 12) ? 1 : 0;
    const tasks = t.rows.map((r, i) => ({ id: String(i + 1), title: r[col] || '', status: '', owner: '', due: '', priority: '', deps: [], parent: '', description: '' })).filter((x) => x.title);
    if (tasks.length) { notes.push('No column names were found, so each row was read as one task. Check them below.'); return { format, kind: 'guess', name, tasks, notes }; }
  }
  throw new UploadError('No tasks were found in this file. Add a column named Task or Summary.');
}

/** Jira exports: when no Epic/Parent names a deliverable, distinct Fix Versions do (only if there is more than one). */
function fillFixVersions(tasks, format) {
  if (!/^Jira/.test(format)) return;
  const fixes = new Set(tasks.map((t) => String(t.fix || '').split(',')[0].trim()).filter(Boolean));
  if (fixes.size < 2) return;
  for (const t of tasks) if (!String(t.parent || '').trim()) t.parent = String(t.fix || '').split(',')[0].trim();
}

function exact(tasks, format, name, notes) {
  if (!tasks.length) throw new UploadError('No tasks were found in this file.');
  return { format, kind: 'exact', name, tasks: tasks.map((t, i) => ({ ...t, id: String(t.id || i + 1) })), notes };
}
function guess(lines, format, name, notes) {
  const r = textTasks(lines.map((l) => String(l)));
  if (!r.tasks.length) throw new UploadError('No tasks could be found in this ' + format + ' file. Try a list with one task per line or bullet.');
  notes.push('Best-guess reading of a ' + format + ' file. Check the list before scoring.');
  return { format, kind: 'guess', name: r.title && r.title.length <= 60 ? r.title : name, tasks: r.tasks, notes, lines };
}

// ---------- Tasks -> Jira-shaped issues -> the same engine ----------
const STATUS = { open: { name: 'To Do', statusCategory: { key: 'new' } }, prog: { name: 'In Progress', statusCategory: { key: 'indeterminate' } }, done: { name: 'Done', statusCategory: { key: 'done' } } };
const BLOCKS = { name: 'Blocks', inward: 'is blocked by', outward: 'blocks' };
const doc = (...paras) => ({ type: 'doc', version: 1, content: paras.filter(Boolean).map((t) => ({ type: 'paragraph', content: [{ type: 'text', text: t }] })) });

function toDate(v) {
  const s = String(v || '').trim();
  if (!s) return undefined;
  if (/^\d{4}-\d{2}-\d{2}/.test(s)) return s.slice(0, 10);
  const d = new Date(s.includes('/') && s.split('/').length === 2 ? s + '/2026' : s);
  return Number.isNaN(d.getTime()) ? undefined : d.toISOString().slice(0, 10);
}

// ---------- Stable keys, codes and "needs first" references (shared by the CHECK step and the scoring) ----------
const KEY_SHAPE = /^[A-Za-z][A-Za-z0-9]*-\d+$/;
const pad3 = (n) => String(n).padStart(3, '0');
export const prefixOf = (name) => (String(name || 'Upload').replace(/[^A-Za-z]/g, '').slice(0, 4).toUpperCase() || 'UPL').padEnd(2, 'X');

/**
 * Gives every row a key and a code once, when the file is read. They never change after that: removing, editing or adding
 * rows keeps every other row's key and code. Rows with a Jira key keep it; rows with a number use it; others use their position.
 */
export function assignKeys(tasks, { name = 'Upload' } = {}) {
  const prefix = prefixOf(name);
  const used = new Set();
  const out = tasks.map((t, i) => {
    if (t.key && KEY_SHAPE.test(t.key)) { used.add(String(t.key).toUpperCase()); return { ...t, key: String(t.key).toUpperCase() }; }
    const id = String(t.id ?? '').trim();
    let key = KEY_SHAPE.test(id) ? id.toUpperCase() : prefix + '-' + (/^\d+$/.test(id) ? String(+id) : String(i + 1));
    if (used.has(key)) { let n = 1000 + i; while (used.has(prefix + '-' + n)) n += 1; key = prefix + '-' + n; }
    used.add(key);
    return { ...t, key };
  });
  return withCodes(out);
}

/** Adds the short code (T + the key's number, the same code the scored page uses) to each row. */
export function withCodes(tasks) {
  const num = (k) => +String(k).split('-').pop();
  const count = new Map();
  for (const t of tasks) count.set(num(t.key), (count.get(num(t.key)) || 0) + 1);
  return tasks.map((t) => ({ ...t, code: 'T' + pad3(num(t.key)) + (count.get(num(t.key)) > 1 ? '-' + String(t.key).split('-')[0].toUpperCase() : '') }));
}

/** A new, empty row with the next free number. */
export function newRow(tasks, { name = 'Upload' } = {}) {
  const prefix = prefixOf(name);
  const max = tasks.reduce((m, t) => Math.max(m, +String(t.key || '').split('-').pop() || 0), 0);
  const uid = tasks.reduce((m, t) => Math.max(m, Number(t.uid) || 0), -1) + 1;
  return { uid, id: String(max + 1), key: prefix + '-' + (max + 1), code: 'T' + pad3(max + 1), title: '', status: 'To Do', owner: '', due: '', priority: '', deps: [], depsText: '', parent: '', description: '', ac: '', added: true };
}

/** "Needs first" text into entries. Empty entries (",," or a trailing comma) are kept as '' so the CHECK step can flag them. */
export function splitDeps(text) {
  const s = String(text ?? '').trim();
  if (!s) return [];
  return s.split(/\s*[,;]\s*/).map((x) => x.trim().replace(/^#/, ''));
}

const live = (t) => t && !t.removed;

/** Lookup tables for "needs first" entries, built once per check so big files stay fast (same matching order as before). */
export function refIndex(tasks, { name = 'Upload' } = {}) {
  const maps = { key: new Map(), code: new Map(), numPrefix: new Map(), id: new Map(), num: new Map(), idUp: new Map(), title: new Map() };
  const put = (m, k, t) => { if (k === '' || k == null) return; const cur = m.get(k); if (!cur) m.set(k, t); else if (!live(cur) && live(t)) m.set(k, t); };
  const prefix = prefixOf(name);
  for (const t of tasks) {
    const key = String(t.key || '');
    put(maps.key, key.toUpperCase(), t);
    put(maps.code, String(t.code || '').toUpperCase(), t);
    const n = +key.split('-').pop();
    if (key && Number.isFinite(n)) { put(maps.num, n, t); if (key.split('-')[0] === prefix) put(maps.numPrefix, n, t); }
    const id = String(t.id ?? '').trim();
    put(maps.id, id, t); put(maps.idUp, id.toUpperCase(), t);
    put(maps.title, String(t.title || '').trim().toLowerCase(), t);
  }
  return maps;
}

/**
 * What one "needs first" entry points to. Accepts the key (LAUN-2), the code (T002), the row number (2), the file's own id, or the exact description.
 * Returns { kind: 'ok' | 'outside' | 'self' | 'removed' | 'unknown' | 'blank-target' | 'empty', key?, task? }.
 */
export function resolveRef(ref, tasks, self = null, { name = 'Upload', index = null } = {}) {
  const r = String(ref ?? '').trim().replace(/^#/, '');
  if (!r) return { kind: 'empty' };
  const up = r.toUpperCase(); const low = r.toLowerCase();
  const ix = index || refIndex(tasks, { name });
  const t = ix.key.get(up) || ix.code.get(up)
    || (/^\d+$/.test(r) ? ix.numPrefix.get(+r) || ix.id.get(r) || ix.num.get(+r) : null)
    || ix.idUp.get(up) || ix.title.get(low) || null;
  if (!t) return KEY_SHAPE.test(r) && up.split('-')[0] !== prefixOf(name) ? { kind: 'outside', key: up } : { kind: 'unknown' };
  if (self && t.key === self.key) return { kind: 'self', task: t };
  if (t.removed) return { kind: 'removed', task: t };
  if (!String(t.title || '').trim()) return { kind: 'blank-target', task: t };
  return { kind: 'ok', key: t.key, task: t };
}

/**
 * "Needs first" text into entries: commas and semicolons separate entries, and so do spaces when every word is a row
 * ("T002 T003" or "2 3"). An entry that is a row's exact description keeps its spaces.
 */
export function parseDeps(text, tasks, self = null, { name = 'Upload', index = null } = {}) {
  const ix = index || refIndex(tasks, { name });
  const out = [];
  for (const e of splitDeps(text)) {
    if (e && /\s/.test(e) && resolveRef(e, tasks, self, { name, index: ix }).kind === 'unknown') {
      const words = e.split(/\s+/).filter(Boolean);
      if (words.length > 1 && words.every((w) => !['unknown', 'empty'].includes(resolveRef(w, tasks, self, { name, index: ix }).kind))) { out.push(...words); continue; }
    }
    out.push(e);
  }
  return out;
}

/**
 * The CHECK step's own check. Returns { problems: number, rows: Map uid -> { title?: string, deps: string[], outside: string[] } }.
 * Approve stays off until problems is 0. Outside keys (from another Jira project) are allowed and only noted.
 */
export function checkTasks(tasks, { name = 'Upload' } = {}) {
  const rows = new Map();
  const get = (t) => { if (!rows.has(t.uid)) rows.set(t.uid, { deps: [], outside: [] }); return rows.get(t.uid); };
  let problems = 0;
  const edges = new Map();
  const index = refIndex(tasks, { name });
  for (const t of tasks.filter(live)) {
    const row = get(t);
    if (!String(t.title || '').trim()) { row.title = 'Add a description, or remove this row.'; problems += 1; }
    const entries = parseDeps(t.depsText ?? (t.deps || []).join(', '), tasks, t, { name, index });
    const keys = [];
    entries.forEach((e) => {
      const res = resolveRef(e, tasks, t, { name, index });
      const say = { empty: 'There is an empty entry. Remove the extra comma.', unknown: '"' + e + '" does not match any row. Use a row number like 2, a code like T002, or a key. Separate several with commas or spaces.',
        self: 'A task cannot need itself ("' + e + '").', removed: '"' + e + '" is a removed row. Undo the removal, or take it out here.',
        'blank-target': '"' + e + '" is a row with no description yet.' }[res.kind];
      if (say) { row.deps.push(say); problems += 1; }
      else if (res.kind === 'outside') row.outside.push(res.key);
      else if (res.kind === 'ok' && !keys.includes(res.key)) keys.push(res.key);
    });
    edges.set(t.key, keys);
  }
  // Loops: A needs B and B needs A (or longer). Each row in a loop is flagged once.
  const byKey = new Map(tasks.map((t) => [t.key, t]));
  const state = new Map(); const inLoop = new Map();
  // Depth-first walk without recursion (a 5,000-row chain is fine). Same order and loops as a recursive walk.
  const visit = (start) => {
    const path = []; const pos = new Map(); const stack = [[start, 0]];
    state.set(start, 1); path.push(start); pos.set(start, 0);
    while (stack.length) {
      const top = stack[stack.length - 1]; const k = top[0]; const next = edges.get(k) || [];
      if (top[1] >= next.length) { stack.pop(); path.pop(); pos.delete(k); state.set(k, 2); continue; }
      const n = next[top[1]++];
      if (state.get(n) === 1) { const loop = path.slice(pos.get(n)); loop.forEach((x, i) => { if (!inLoop.has(x)) { const r = [...loop.slice(i), ...loop.slice(0, i)]; inLoop.set(x, [...r, x]); } }); }
      else if (!state.has(n)) { state.set(n, 1); pos.set(n, path.length); path.push(n); stack.push([n, 0]); }
    }
  };
  for (const k of edges.keys()) if (!state.has(k)) visit(k);
  for (const [k, loop] of inLoop) { const t = byKey.get(k); get(t).deps.push('Loop: ' + loop.map((x) => byKey.get(x)?.code || x).join(' needs ') + '. Remove one of these.'); problems += 1; }
  return { problems, rows };
}

/**
 * Turns the (checked) task list into Jira-shaped issues. Keys are the stable keys from assignKeys (never renumbered).
 * "Needs first" entries are matched the same way the CHECK step matches them; a key from another Jira project becomes an
 * outside item, the way Jira shows blockers from other projects. Entries that match nothing are dropped (the CHECK step flags them).
 */
export function tasksToIssues(tasks, { name = 'Upload', now = Date.now() } = {}) {
  const keyed = tasks.every((t) => t && t.key && t.code) ? tasks : assignKeys(tasks.filter(Boolean), { name });
  const issues = keyed.filter((t) => live(t) && String(t.title || '').trim()).map((t) => ({ key: t.key, t }));
  const byKey = new Map(issues.map((x) => [x.key, x]));
  const outside = new Map();
  const blockersOf = new Map(issues.map((x) => [x.key, new Set()]));
  const index = refIndex(keyed, { name });
  const refs = (t) => (t.depsText != null ? parseDeps(t.depsText, keyed, t, { name, index }) : (t.deps || []).map(String));
  for (const { key, t } of issues) {
    for (const d of refs(t)) {
      const res = resolveRef(d, keyed, t, { name, index });
      if (res.kind === 'ok' && byKey.has(res.key)) blockersOf.get(key).add(res.key);
      else if (res.kind === 'outside') { if (!outside.has(res.key)) outside.set(res.key, { ref: res.key }); blockersOf.get(key).add(res.key); }
    }
    for (const b of t.blocks || []) { const res = resolveRef(b, keyed, t, { name, index }); if (res.kind === 'ok' && byKey.has(res.key)) blockersOf.get(res.key).add(key); }
  }
  const stamp = new Date(now).toISOString();
  const info = (k) => { const x = byKey.get(k); if (x) return { summary: x.t.title, status: STATUS[statusKey(x.t.status)] }; return { summary: outside.get(k).ref, status: STATUS.open }; };
  const out = issues.map(({ key, t }) => ({
    key,
    fields: {
      summary: String(t.title).trim(), status: STATUS[statusKey(t.status)], issuetype: { name: t.type && !/summary/i.test(t.type) ? t.type : 'Task' },
      priority: { name: ['Highest', 'High', 'Medium', 'Low', 'Lowest'].find((p) => p.toLowerCase() === String(t.priority || '').trim().toLowerCase()) || 'Medium' },
      assignee: String(t.owner || '').trim() ? { accountId: 'up-' + String(t.owner).trim(), displayName: String(t.owner).trim() } : null,
      fixVersions: [{ name }], updated: stamp, created: stamp, duedate: toDate(t.due),
      // An "Acceptance criteria" column (or the CHECK step's field) counts as acceptance criteria for the task.
      description: doc(t.description || String(t.title).trim() + '.', String(t.ac || '').trim() ? 'Acceptance criteria: ' + String(t.ac).trim() : null),
      ...(String(t.parent || '').trim() ? { uploadDeliverable: String(t.parent).trim() } : {}),
      issuelinks: [...blockersOf.get(key)].map((b) => ({ type: BLOCKS, inwardIssue: { key: b, fields: info(b) } })),
      subtasks: [], comment: { comments: [] }, labels: [],
    },
    changelog: { histories: [] },
  }));
  for (const [k, o] of outside) out.push({ key: k, fields: { summary: o.ref, status: STATUS.open, issuetype: { name: 'Task' }, priority: { name: 'Medium' }, assignee: null, fixVersions: [{ name: 'Outside' }], updated: stamp, created: stamp, description: doc(o.ref), issuelinks: [], subtasks: [], comment: { comments: [] }, labels: [] }, changelog: { histories: [] } });
  return out;
}

/** Builds the full 7-step page data for an uploaded task list, with the same engine the Jira page uses. */
export function buildUploadView(tasks, { name = 'Upload', preset = 'standard', now = Date.now() } = {}) {
  const issues = tasksToIssues(tasks, { name, now });
  const report = assessRelease(issues, { now, rules: getRules(preset), projectKey: 'UPLOAD', version: name });
  const view = buildReleaseView(report, { preset });
  return JSON.parse(JSON.stringify(view));
}
