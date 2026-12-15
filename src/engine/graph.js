// Dependency map: which task must finish before which. Edges point from prerequisite to the task it feeds.
const WEIGHTS = { direct: 4, downstream: 3, held: 2, early: 1.5, fanIn: 2, own: 1, health: 0.02, inRelease: 0.5 };
const PRIORITY_WEIGHT = { Highest: 3, High: 2, Medium: 1, Low: 0.75, Lowest: 0.5 };
const arr = (x) => (Array.isArray(x) ? x : []);
const catOf = (status) => status?.statusCategory?.key || 'new';

export function buildGraph(rawIssues) {
  const nodes = new Map();
  const edges = new Map(); // "from>to" -> kind
  const node = (key, fields = {}, inRelease = false) => {
    if (!key) return null;
    const cur = nodes.get(key) || { key, summary: '', cat: 'new', inRelease: false, priority: 'Medium' };
    if (fields.summary) cur.summary = fields.summary;
    if (fields.status) cur.cat = catOf(fields.status);
    if (fields.priority?.name) cur.priority = fields.priority.name;
    cur.inRelease = cur.inRelease || inRelease;
    nodes.set(key, cur);
    return cur;
  };
  const edge = (from, to, kind) => { if (from && to && from !== to && !edges.has(from + '>' + to)) edges.set(from + '>' + to, kind); };

  for (const i of arr(rawIssues)) {
    const f = i?.fields || {};
    if (!i?.key) continue;
    node(i.key, f, true);
    for (const l of arr(f.issuelinks)) {
      const inward = (l.type?.inward || '').toLowerCase();
      const outward = (l.type?.outward || '').toLowerCase();
      if (l.inwardIssue && inward.includes('blocked by')) { node(l.inwardIssue.key, l.inwardIssue.fields); edge(l.inwardIssue.key, i.key, 'link'); }
      if (l.outwardIssue && /\bblocks\b/.test(outward)) { node(l.outwardIssue.key, l.outwardIssue.fields); edge(i.key, l.outwardIssue.key, 'link'); }
    }
    for (const s of arr(f.subtasks)) { node(s.key, s.fields); edge(s.key, i.key, 'subtask'); }
    if (f.parent?.key) { node(f.parent.key, f.parent.fields); edge(i.key, f.parent.key, 'parent'); }
  }
  const out = new Map(); const inn = new Map();
  for (const k of nodes.keys()) { out.set(k, []); inn.set(k, []); }
  for (const [e, kind] of edges) { const [a, b] = e.split('>'); out.get(a).push({ key: b, kind }); inn.get(b).push({ key: a, kind }); }
  return { nodes, out, inn };
}

const isOpen = (g, k) => g.nodes.get(k)?.cat !== 'done';

function walk(g, start, dir) {
  const seen = new Set(); const stack = [start];
  while (stack.length) {
    const k = stack.pop();
    for (const n of (dir === 'down' ? g.out : g.inn).get(k) || []) {
      if (!isOpen(g, n.key) || seen.has(n.key) || n.key === start) continue;
      seen.add(n.key); stack.push(n.key);
    }
  }
  return seen;
}

function depthOf(g, k, memo = new Map(), path = new Set()) {
  if (memo.has(k)) return memo.get(k);
  if (path.has(k)) return 0; // cycle guard
  path.add(k);
  let d = 0;
  for (const p of g.inn.get(k) || []) if (isOpen(g, p.key)) d = Math.max(d, 1 + depthOf(g, p.key, memo, path));
  path.delete(k);
  memo.set(k, d);
  return d;
}

// Open prerequisites and what each task feeds, per task key.
export function linksFor(g, key, version = null) {
  const prerequisites = (g.inn.get(key) || []).filter((p) => isOpen(g, p.key))
    .map((p) => ({ key: p.key, summary: g.nodes.get(p.key).summary, kind: p.kind, inRelease: g.nodes.get(p.key).inRelease }))
    .sort((a, b) => a.key.localeCompare(b.key));
  const deliverables = (g.out.get(key) || [])
    .map((d) => ({ key: d.key, summary: g.nodes.get(d.key).summary, kind: d.kind }))
    .sort((a, b) => a.key.localeCompare(b.key));
  if (version) deliverables.push({ key: String(version), summary: 'Release', kind: 'release' });
  return { prerequisites, deliverables };
}

const popcount = (x) => { x -= (x >>> 1) & 0x55555555; x = (x & 0x33333333) + ((x >>> 2) & 0x33333333); return (((x + (x >>> 4)) & 0x0f0f0f0f) * 0x01010101) >>> 24; };

/**
 * For a wait map with no loops: every open task's open descendants and ancestors as bit sets, and its depth, in one pass each
 * (big uploads stay fast). Returns null when the open tasks wait on each other in a loop, so the step-by-step walk is used.
 */
function openClosure(g, open) {
  const n = open.length; const idx = new Map(open.map((k, i) => [k, i]));
  const outs = open.map((k) => (g.out.get(k) || []).filter((d) => idx.has(d.key)).map((d) => idx.get(d.key)));
  const ins = open.map(() => []);
  outs.forEach((o, i) => o.forEach((j) => ins[j].push(i)));
  const indeg = new Int32Array(n); for (let j = 0; j < n; j++) indeg[j] = ins[j].length;
  const order = []; for (let i = 0; i < n; i++) if (!indeg[i]) order.push(i);
  for (let h = 0; h < order.length; h++) for (const j of outs[order[h]]) if (--indeg[j] === 0) order.push(j);
  if (order.length < n) return null;
  const W = (n + 31) >>> 5;
  const desc = new Array(n); const anc = new Array(n); const depth = new Int32Array(n);
  for (let t = n - 1; t >= 0; t--) { const i = order[t]; const b = new Uint32Array(W); for (const j of outs[i]) { b[j >>> 5] |= 1 << (j & 31); const d = desc[j]; for (let w = 0; w < W; w++) b[w] |= d[w]; } desc[i] = b; }
  for (let t = 0; t < n; t++) { const i = order[t]; const b = new Uint32Array(W); let dp = 0; for (const j of ins[i]) { b[j >>> 5] |= 1 << (j & 31); const a = anc[j]; for (let w = 0; w < W; w++) b[w] |= a[w]; dp = Math.max(dp, 1 + depth[j]); } anc[i] = b; depth[i] = dp; }
  return { idx, desc, anc, depth, W };
}

// Ranks every open task and prerequisite. Returns [{ rank, key, summary, inRelease, cat }].
export function rankTasks(g, { health = {} } = {}) {
  const memo = new Map();
  const open = [...g.nodes.keys()].filter((k) => isOpen(g, k));
  const fast = openClosure(g, open);
  // Priority weights by class, so "held" is a few bit counts instead of a walk (the weights add up exactly either way).
  const classes = fast ? [...new Set(open.map((k) => PRIORITY_WEIGHT[g.nodes.get(k).priority] ?? 1))].map((wt) => {
    const m = new Uint32Array(fast.W); open.forEach((k, i) => { if ((PRIORITY_WEIGHT[g.nodes.get(k).priority] ?? 1) === wt) m[i >>> 5] |= 1 << (i & 31); }); return { wt, m };
  }) : [];
  const count = (b) => { let c = 0; for (let w = 0; w < b.length; w++) if (b[w]) c += popcount(b[w]); return c; };
  const depthAt = (k) => (fast ? fast.depth[fast.idx.get(k)] : depthOf(g, k, memo));
  const maxDepth = Math.max(0, ...open.map(depthAt));
  const scored = open.map((k) => {
    const n = g.nodes.get(k);
    const direct = (g.out.get(k) || []).filter((d) => isOpen(g, d.key)).length;
    let downSize; let held; let fanIn;
    if (fast) {
      const i = fast.idx.get(k); const d = fast.desc[i];
      downSize = count(d); fanIn = count(fast.anc[i]); held = 0;
      for (const c of classes) { let x = 0; for (let w = 0; w < d.length; w++) { const v = d[w] & c.m[w]; if (v) x += popcount(v); } held += c.wt * x; }
    } else {
      const down = walk(g, k, 'down');
      downSize = down.size; held = [...down].reduce((s, x) => s + (PRIORITY_WEIGHT[g.nodes.get(x).priority] ?? 1), 0); fanIn = walk(g, k, 'up').size;
    }
    const early = downSize ? maxDepth - depthAt(k) : 0;
    const s = WEIGHTS.direct * direct + WEIGHTS.downstream * downSize + WEIGHTS.held * held + WEIGHTS.early * early
      + WEIGHTS.fanIn * fanIn + WEIGHTS.own * (PRIORITY_WEIGHT[n.priority] ?? 1)
      + WEIGHTS.health * (100 - (health[k] ?? 100)) + (n.inRelease ? WEIGHTS.inRelease : 0);
    return { key: k, summary: n.summary, inRelease: n.inRelease, cat: n.cat, s };
  });
  scored.sort((a, b) => b.s - a.s || a.key.localeCompare(b.key));
  return scored.map(({ s: _s, ...rest }, i) => ({ rank: i + 1, ...rest }));
}
