// Runs a job in the score worker. If a worker cannot start (old browser or a strict page policy), the same job runs on the page.
/* global __SCORE_WORKER_SRC__, __SCORE_WORKER_FILE__ */
const SRC = typeof __SCORE_WORKER_SRC__ === 'string' ? __SCORE_WORKER_SRC__ : '';
const FILE = typeof __SCORE_WORKER_FILE__ === 'string' ? __SCORE_WORKER_FILE__ : '';
let worker = null;
let failed = false;
let seq = 0;
const pending = new Map();

function start() {
  if (failed || typeof Worker === 'undefined') return null;
  if (worker) return worker;
  try {
    if (FILE) worker = new Worker(new URL(FILE, document.baseURI));
    else if (SRC && typeof Blob !== 'undefined' && typeof URL.createObjectURL === 'function') worker = new Worker(URL.createObjectURL(new Blob([SRC], { type: 'text/javascript' })));
    else { failed = true; return null; }
  } catch { failed = true; worker = null; return null; }
  worker.onmessage = (e) => {
    const m = e.data || {};
    const p = pending.get(m.id);
    if (!p) return;
    if (m.progress) { if (p.onProgress) p.onProgress(m.progress); return; }
    pending.delete(m.id);
    if (m.ok) p.resolve(m.result); else p.reject(new Error(m.message));
  };
  worker.onerror = (e) => {
    if (e && e.preventDefault) e.preventDefault();
    failed = true;
    try { worker.terminate(); } catch { /* already gone */ }
    worker = null;
    const jobs = [...pending.values()];
    pending.clear();
    for (const p of jobs) p.fallback();
  };
  return worker;
}

/** Runs op in the worker, or calls fallback() on the page when there is no worker. Returns a promise of the result. */
export function runJob(op, args, fallback, onProgress) {
  const viaPage = () => new Promise((resolve) => setTimeout(resolve, 0)).then(fallback);
  const w = start();
  if (!w) return viaPage();
  return new Promise((resolve, reject) => {
    const id = ++seq;
    pending.set(id, { resolve, reject, onProgress, fallback: () => viaPage().then(resolve, reject) });
    try { w.postMessage({ id, op, args }); } catch { pending.delete(id); failed = true; viaPage().then(resolve, reject); }
  });
}

export const workerState = () => (worker ? 'worker' : failed ? 'page' : 'not started');
