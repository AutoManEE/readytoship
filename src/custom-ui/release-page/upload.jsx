// @ts-nocheck
// UPLOAD: read a task file in this page (no network, nothing written to Jira). Every format goes through the CHECK step,
// where each row keeps the code it got when the file was read. Approve stays off until every problem is fixed.
// Reading and scoring run in a background worker, so a big file never freezes the page.
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { ACCEPT, assignKeys, buildUploadView, checkTasks, MAX_TASKS, MAX_UPLOAD_BYTES, newRow, readUpload, statusKey } from '../../engine/upload.js';
import { runJob } from './worker-client.js';

const STATUS_LABEL = { open: 'To do', prog: 'In progress', done: 'Done' };
export const SUPPORTED_SHORT = 'Excel, CSV, PDF, Word, text, Project XML, Jira CSV or JSON';
const MB = Math.round(MAX_UPLOAD_BYTES / (1024 * 1024));
const PAGE = 100; // CHECK shows this many rows at a time, plus every row with a problem
const nTasks = (n) => n.toLocaleString('en-US') + (n === 1 ? ' task' : ' tasks');

/** The Upload button. An unsupported or unreadable file shows its message right here, and the release stays on screen. */
export function UploadButton({ onFile, error, onDismiss }) {
  const ref = useRef(null);
  const errRef = useRef(null);
  useEffect(() => { if (error && errRef.current) errRef.current.focus(); }, [error]);
  return (
    <span className="upload-ctl">
      <button type="button" className="btn upload-btn" aria-describedby={'upload-hint' + (error ? ' upload-error' : '')} onClick={() => ref.current && ref.current.click()}>Upload</button>
      <span id="upload-hint" className="hint">{SUPPORTED_SHORT} · up to {MB} MB, {MAX_TASKS.toLocaleString('en-US')} tasks</span>
      <input ref={ref} type="file" accept={ACCEPT} className="upload-input" aria-label="Upload a task file" data-testid="upload-input" tabIndex={-1}
        onChange={(e) => { const f = e.target.files && e.target.files[0]; e.target.value = ''; if (f) onFile(f); }} />
      {error ? (
        <span id="upload-error" className="upload-error" role="alert" tabIndex={-1} ref={errRef}>
          <span>{error.file}: {error.message}{/supported/i.test(error.message) ? '' : ' Supported: ' + SUPPORTED_SHORT + '.'}</span>
          <button type="button" className="btn ghost small-btn" onClick={onDismiss}>Dismiss</button>
        </span>
      ) : null}
    </span>
  );
}

export function useUpload(preset) {
  const [state, setState] = useState(null); // { stage: 'busy' | 'check' | 'result' | 'error', ... }
  const busy = (file, text, step) => setState((s) => ({ stage: 'busy', file, text, step, back: s && s.stage === 'result' ? s : s && s.back }));
  const open = async (file) => {
    try {
      busy(file.name, 'Reading ' + file.name + '…', 1);
      const bytes = new Uint8Array(await file.arrayBuffer());
      const r = await runJob('read', { name: file.name, bytes }, () => readUpload(file.name, bytes));
      busy(file.name, 'Found ' + nTasks(r.tasks.length) + '. Getting them ready to check…', 2);
      await new Promise((ok) => setTimeout(ok, 0));
      const tasks = assignKeys(r.tasks.map((t, i) => ({ ...t, uid: i, status: STATUS_LABEL[statusKey(t.status)], depsText: (t.deps || []).join(', '), ac: t.ac || '' })), { name: r.name });
      setState({ stage: 'check', file: file.name, read: r, tasks });
    } catch (e) {
      setState((s) => ({ stage: 'error', file: file.name, message: e && e.message ? e.message : 'This file could not be read.', back: s && s.back }));
    }
  };
  const score = (tasks, name, p) => runJob('score', { tasks, opts: { name, preset: p }, count: tasks.length }, () => buildUploadView(tasks, { name, preset: p }));
  const approve = async () => {
    const s = state;
    const tasks = s.tasks.filter((t) => !t.removed && String(t.title || '').trim());
    if (!tasks.length) return;
    if (checkTasks(s.tasks, { name: s.read.name }).problems) return;
    busy(s.file, 'Scoring ' + nTasks(tasks.length) + '…', 3);
    try {
      const view = await score(s.tasks, s.read.name, preset);
      setState({ ...s, stage: 'result', approved: tasks.length, view, preset });
    } catch (e) {
      setState({ ...s, stage: 'error', message: e && e.message ? e.message : 'These tasks could not be scored.' });
    }
  };
  const rebuild = async (p) => {
    const s = state;
    if (!s || s.stage !== 'result') return null;
    const view = await score(s.tasks, s.read.name, p);
    setState((cur) => (cur && cur.stage === 'result' && cur.tasks === s.tasks ? { ...cur, view, preset: p } : cur));
    return view;
  };
  // Closing an error goes back to the file release that was showing before, if there was one.
  const close = () => setState((s) => (s && s.stage === 'error' && s.back ? s.back : null));
  const edit = (uid, patch) => setState((s) => ({ ...s, tasks: s.tasks.map((t) => (t.uid === uid ? { ...t, ...patch } : t)) }));
  const add = () => setState((s) => ({ ...s, tasks: [...s.tasks, newRow(s.tasks, { name: s.read.name })] }));
  return { state, open, approve, rebuild, close, edit, add };
}

export function UploadBusy({ state }) {
  return (
    <section className="card upload-card" aria-label="Upload progress">
      <div role="status" className="busy-line">{state.text}</div>
      <progress className="busy-bar" max={3} value={state.step} aria-label={'Step ' + state.step + ' of 3'} />
    </section>
  );
}

const Problem = ({ id, list }) => (list && list.length ? <div id={id} className="cell-error">{list.map((m, i) => <div key={i}>{m}</div>)}</div> : null);

export function UploadCheck({ state, onEdit, onAdd, onApprove, onClose }) {
  const check = useMemo(() => checkTasks(state.tasks, { name: state.read.name }), [state.tasks, state.read.name]);
  const left = state.tasks.filter((t) => !t.removed && String(t.title || '').trim()).length;
  const note = (state.read.notes || []).filter((n) => !/check (the list|them)/i.test(n)).join(' ');
  const [limit, setLimit] = useState(PAGE);
  const headRef = useRef(null);
  const focusNew = useRef(false);
  useEffect(() => { if (headRef.current) headRef.current.focus(); }, []);
  const hasProblem = (t) => { const p = check.rows.get(t.uid); return p && !t.removed && (p.title || p.deps.length); };
  const rows = state.tasks.filter((t, i) => i < limit || t.added || hasProblem(t));
  const hidden = state.tasks.length - rows.length;
  const last = state.tasks[state.tasks.length - 1];
  useEffect(() => {
    if (!focusNew.current || !last) return;
    focusNew.current = false;
    const el = document.getElementById('desc-' + last.uid);
    if (el) el.focus();
  }, [last]);
  return (
    <section className="card upload-card" aria-labelledby="check-head">
      <div className="upload-head">
        <h2 id="check-head" tabIndex={-1} ref={headRef}>Check the tasks from {state.file}</h2>
        <span className="pill call">Preview only · nothing is written to Jira</span>
        <button type="button" className="btn ghost right" onClick={onClose}>Cancel</button>
      </div>
      <p className="lead">Read as {state.read.format}. Fix any description, acceptance criteria, deliverable, owner or status. In "Needs first", type row numbers (2), codes (T002) or keys, separated by commas or spaces. Codes never change when you remove a row. {note}</p>
      <div className="table-wrap">
        <table className="codes check-table">
          <thead><tr><th>Code</th><th>Description</th><th>Acceptance criteria</th><th>Deliverable</th><th>Needs first</th><th>Owner</th><th>Status</th><th><span className="sr-only">Remove</span></th></tr></thead>
          <tbody>
            {rows.map((t) => {
              const p = check.rows.get(t.uid) || { deps: [], outside: [] };
              const c = t.code || '';
              return (
                <tr key={t.uid} className={t.removed ? 'removed' : ''}>
                  <td className="code" data-label="Code"><span className="code-chip">{c}</span></td>
                  <td className="desc" data-label="Description">
                    <input id={'desc-' + t.uid} className="cell-input" aria-label={'Description ' + c} value={t.title} disabled={t.removed} aria-invalid={p.title ? true : undefined} aria-describedby={p.title ? 'e-t-' + t.uid : undefined} onChange={(e) => onEdit(t.uid, { title: e.target.value })} />
                    {t.removed ? null : <Problem id={'e-t-' + t.uid} list={p.title ? [p.title] : []} />}
                  </td>
                  <td className="short" data-label="Acceptance criteria"><input className="cell-input" aria-label={'Acceptance criteria ' + c} value={t.ac || ''} disabled={t.removed} placeholder="None yet" onChange={(e) => onEdit(t.uid, { ac: e.target.value })} /></td>
                  <td className="short" data-label="Deliverable"><input className="cell-input" aria-label={'Deliverable ' + c} value={t.parent || ''} disabled={t.removed} onChange={(e) => onEdit(t.uid, { parent: e.target.value })} /></td>
                  <td className="short" data-label="Needs first">
                    <input className="cell-input" aria-label={'Needs first ' + c} value={t.depsText} disabled={t.removed} placeholder="None" aria-invalid={p.deps.length ? true : undefined} aria-describedby={p.deps.length ? 'e-d-' + t.uid : undefined} onChange={(e) => onEdit(t.uid, { depsText: e.target.value })} />
                    {t.removed ? null : <Problem id={'e-d-' + t.uid} list={p.deps} />}
                    {!t.removed && p.outside.length ? <div className="hint">Outside this release: {p.outside.join(', ')}</div> : null}
                  </td>
                  <td className="short" data-label="Owner"><input className="cell-input" aria-label={'Owner ' + c} value={t.owner || ''} disabled={t.removed} placeholder="No owner" onChange={(e) => onEdit(t.uid, { owner: e.target.value })} /></td>
                  <td className="short" data-label="Status">
                    <select className="cell-input" aria-label={'Status ' + c} value={STATUS_LABEL[statusKey(t.status)]} disabled={t.removed} onChange={(e) => onEdit(t.uid, { status: e.target.value })}>
                      {Object.values(STATUS_LABEL).map((s) => <option key={s} value={s}>{s}</option>)}
                    </select>
                  </td>
                  <td className="act-col" data-label="Remove"><button type="button" className="btn ghost small-btn" aria-label={(t.removed ? 'Undo remove ' : 'Remove ') + c} onClick={() => onEdit(t.uid, { removed: !t.removed })}>{t.removed ? 'Undo' : 'Remove'}</button></td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      {hidden > 0 ? <div className="btn-row"><span className="muted">{nTasks(hidden)} without problems are not shown.</span><button type="button" className="btn ghost" onClick={() => setLimit((n) => n + PAGE * 5)}>Show {Math.min(hidden, PAGE * 5).toLocaleString('en-US')} more</button></div> : null}
      <div className="next-row">
        <button type="button" className="btn" onClick={() => { focusNew.current = true; onAdd(); }}>Add row</button>
        <span className="right" role="status">{check.problems ? check.problems + (check.problems === 1 ? ' problem' : ' problems') + ' to fix before scoring.' : ''}</span>
        <button type="button" className="btn primary" disabled={!left || check.problems > 0} onClick={onApprove}>Approve {nTasks(left)} and score</button>
      </div>
    </section>
  );
}

export function UploadBanner({ state, onClose }) {
  const r = state.read;
  const headRef = useRef(null);
  useEffect(() => { if (headRef.current) headRef.current.focus(); }, []);
  return (
    <section className="card upload-card upload-banner" aria-labelledby="banner-head">
      <div className="upload-head">
        <h2 id="banner-head" tabIndex={-1} ref={headRef}>Release from a file: {r.name}</h2>
        <span className="pill call">{nTasks(state.approved)} checked and approved · nothing is written to Jira</span>
        <button type="button" className="btn ghost right" onClick={onClose}>Close preview</button>
      </div>
      <p className="lead">From {state.file} ({r.format}). This is a preview. Close it to go back to your Jira releases.</p>
    </section>
  );
}
