// ReadyToShip release page (Forge Custom UI). It asks the resolvers for the page data with invoke() and only draws it.
// The chat runs here from the same report, with the same engine (no outside AI, no network). Jira's own theme (light or dark) is used.
import React, { useEffect, useMemo, useReducer, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { invoke, view as forgeView } from '@forge/bridge';
import { answerQuestion, buildChatContext, CHAT_START, chatReducer, FACES, quickQuestions } from '../../engine/chat.js';
import { FACE_COLORS } from '../../frontend/chat-colors.js';
import { UploadBanner, UploadBusy, UploadButton, UploadCheck, useUpload } from './upload.jsx';

const PRESETS = [{ value: 'startup', label: 'Startup', ready: 70, caveats: 45 }, { value: 'standard', label: 'Standard', ready: 80, caveats: 55 }, { value: 'strict', label: 'Strict', ready: 90, caveats: 70 }];
const STATE_CLASS = { 'not-started': 'st-blue', pending: 'st-red', blocked: 'st-red', missing: 'st-orange', wip: 'st-yellow', complete: 'st-green' };
const SHIP_Q = 'Is this ready to ship?';
const media = (q) => typeof window !== 'undefined' && window.matchMedia ? window.matchMedia(q).matches : false;
const isPhone = () => media('(max-width: 700px)');
const reduceMotion = () => media('(prefers-reduced-motion: reduce)');
const uniq = (list) => [...new Set(list)];

/** A Jira key and its summary, the way the page names every task. */
const Task = ({ t }) => (
  <span className="task"><span className="key">{t.key}</span> <span className="sum">{t.outside && !t.status ? t.summary + ' (outside this release)' : t.summary}</span>
    {t.subtaskOf ? <span className="sub-of"> · Sub-task of {t.subtaskOf}</span> : null}</span>
);
const tasksN = (n) => n + (n === 1 ? ' task' : ' tasks');
const StatePill = ({ k, children }) => <span className={'pill state ' + (STATE_CLASS[k] || 'st-blue')}>{children}</span>;

/** Shows the first few rows of a long list, with a button for the rest. */
function useMore(list, n) {
  const [all, setAll] = useState(false);
  const shown = all ? list : list.slice(0, n);
  const more = list.length > n ? <button type="button" className="btn ghost more" aria-expanded={all} onClick={() => setAll((x) => !x)}>{all ? 'Show fewer' : 'Show all ' + list.length}</button> : null;
  return [shown, more];
}

function StatusBar({ split }) {
  return (
    <div>
      <div className="bar" role="img" aria-label={split.map((s) => s.label + ': ' + tasksN(s.count) + ', ' + s.pct + '%').join('; ')}>
        {split.filter((s) => s.count > 0).map((s) => <span key={s.key} className={'seg ' + STATE_CLASS[s.key]} style={{ flex: s.count + ' 1 0' }} />)}
      </div>
      <div className="legend">{split.map((s) => <span key={s.key} className="leg"><i className={'dot ' + STATE_CLASS[s.key]} aria-hidden="true" />{s.label}: {tasksN(s.count)} · {s.pct}%</span>)}</div>
    </div>
  );
}

function ScoreCard({ v }) {
  const o = v.overview;
  return (
    <section className="card score-card" aria-label="Score">
      <div className="score-line">
        <span className="score">{o.score}<small>%</small></span>
        <p className={'verdict-line v-' + o.line.key}>{o.line.text}</p>
        <span className="muted right">{o.done} of {o.total} done</span>
      </div>
      <StatusBar split={o.split5} />
    </section>
  );
}

function ChatCard({ report, preset, best }) {
  // The page already has the scored report and the best path, so the chat reuses them instead of scoring again.
  const ctx = useMemo(() => (report ? buildChatContext(report, { preset, best, sim: { before: report } }) : null), [report, preset, best]);
  const [chat, dispatch] = useReducer(chatReducer, CHAT_START);
  const [open, setOpen] = useState(() => !isPhone());
  const [draft, setDraft] = useState('');
  const [asked, setAsked] = useState([]);
  useEffect(() => { dispatch(ctx ? { type: 'loaded', ctx } : { type: 'loading' }); }, [ctx]);
  useEffect(() => {
    if (chat.face !== 'thinking' || !ctx) return undefined;
    const answer = () => dispatch({ type: 'answer', answer: answerQuestion(ctx, chat.question) });
    if (reduceMotion()) { answer(); dispatch({ type: 'settle' }); return undefined; } // no face changes to watch
    const t = setTimeout(answer, 350);
    return () => clearTimeout(t);
  }, [chat.face, chat.question, ctx]);
  useEffect(() => {
    if (chat.face !== 'responding') return undefined;
    const t = setTimeout(() => dispatch({ type: 'settle' }), 900);
    return () => clearTimeout(t);
  }, [chat.face, chat.answer]);
  const c = FACE_COLORS[chat.face].preview;
  const face = FACES[chat.face];
  const ready = Boolean(ctx);
  const send = (text) => { const q = String(text).trim(); if (ready && q) { setAsked((a) => uniq([...a, q])); dispatch({ type: 'ask', text: q }); } };
  const showAnswer = chat.answer && chat.face !== 'thinking';
  const starters = ready ? uniq([SHIP_Q, ...quickQuestions(ctx)]) : [];
  const next = showAnswer ? uniq(chat.answer.followUps || []).filter((q) => !asked.includes(q)) : [];
  // The suggested questions stay after every answer: follow-ups for this answer first, then the usual questions.
  const buttons = uniq([...next.slice(0, 3), ...starters]).filter((q) => !showAnswer || q !== chat.question).slice(0, 6);
  return (
    <section className="card chat" data-face={chat.face} style={/** @type {any} */ ({ '--face': c.border, '--face-pill': c.pill, '--face-ink': c.ink })} aria-label="Ask ReadyToShip">
      <div className="chat-head">
        <span className="face-emoji" aria-hidden="true">{face.emoji}</span>
        <span className="face-pill" aria-hidden="true">{face.label}</span>
        <h2 className="chat-title">Ask ReadyToShip</h2>
        <button type="button" className="btn ghost right" aria-expanded={open} aria-controls="chat-body" onClick={() => setOpen((x) => !x)}>{open ? 'Hide chat' : 'Ask a question'}</button>
      </div>
      <div className="sr-only" aria-live="polite" aria-atomic="true">{showAnswer ? chat.answer.lines.join(' ') : ''}</div>
      {open ? (
        <div className="chat-body" id="chat-body">
          {chat.question ? <div className="you">You asked: {chat.question}</div> : null}
          {chat.face === 'thinking' ? <div className="muted">Thinking…</div> : null}
          {showAnswer ? <div className="answer">{chat.answer.lines.map((l, i) => <div key={i}>{l}</div>)}</div> : null}
          {buttons.length ? <div className="btn-row">{showAnswer ? <span className="muted">Ask next:</span> : null}{buttons.map((q) => <button type="button" key={q} className="btn" onClick={() => send(q)}>{q}</button>)}</div> : null}
          <form className="ask-row" onSubmit={(e) => { e.preventDefault(); send(draft); setDraft(''); }}>
            <input className="ask-input" value={draft} onChange={(e) => setDraft(e.target.value)} placeholder="Type a question, like: who owns a task?" aria-label="Your question" />
            <button type="submit" className="btn primary" disabled={!ready}>Ask</button>
          </form>
        </div>
      ) : null}
    </section>
  );
}

function Tabs({ tabs, current, onSelect }) {
  const refs = useRef([]);
  const key = (e, i) => {
    const n = tabs.length; let j = null;
    if (e.key === 'ArrowRight') j = (i + 1) % n; else if (e.key === 'ArrowLeft') j = (i - 1 + n) % n; else if (e.key === 'Home') j = 0; else if (e.key === 'End') j = n - 1;
    if (j != null) { e.preventDefault(); onSelect(j); refs.current[j] && refs.current[j].focus(); }
  };
  return (
    <div className="tabs" role="tablist" aria-label="Views">
      {tabs.map((t, i) => (
        <button key={t.key} ref={(el) => { refs.current[i] = el; }} type="button" role="tab" id={'tab-' + t.key} aria-controls={'panel-' + t.key}
          aria-selected={i === current} tabIndex={i === current ? 0 : -1} className={'tab' + (i === current ? ' on' : '')} onClick={() => onSelect(i)} onKeyDown={(e) => key(e, i)}>{t.label}</button>
      ))}
    </div>
  );
}

function Overview({ v, upload }) {
  const o = v.overview;
  return (
    <div className="stack">
      <div className="upload-row"><h2>Do these first</h2><span className="right"><UploadButton onFile={upload.open} error={upload.error} onDismiss={upload.dismiss} /></span></div>
      <ol className="list">
        {o.topTasks.map((t) => <li key={t.key} className="item"><Task t={t} /><StatePill k={t.stateKey}>{t.status}</StatePill><span className="muted why">{t.why}</span></li>)}
        {!o.topTasks.length ? <li className="item muted">Nothing left to do.</li> : null}
      </ol>
      {o.deliverables.length ? (
        <>
          <h2>Deliverables</h2>
          <ul className="list">{o.deliverables.map((d) => <li key={d.name} className="item"><span>{d.name}</span><span className="muted">{d.tasks} {d.tasks === 1 ? 'task' : 'tasks'}</span></li>)}</ul>
        </>
      ) : null}
    </div>
  );
}

const Waits = ({ list }) => <span className="waits">{list.map((w, i) => <span key={w.key}><Task t={w} />{i < list.length - 1 ? '; ' : ''}</span>)}</span>;

function Blockers({ v }) {
  const b = v.blockers;
  const [blocked, moreB] = useMore(b.blocked, 8);
  const [holding, moreH] = useMore(b.holding, 8);
  const needAll = [...b.missing, ...(b.alsoMissing || [])];
  const [need, moreM] = useMore(needAll, 8);
  return (
    <div className="stack">
      <h2><StatePill k="blocked">Blocked</StatePill> {b.blocked.length} {b.blocked.length === 1 ? 'task waits' : 'tasks wait'} on other work</h2>
      <ul className="list">{blocked.map((x) => <li key={x.key} className="item col"><Task t={x} /><span className="muted">Waits on: <Waits list={x.waitsOn} /></span></li>)}{!b.blocked.length ? <li className="item muted">Nothing is blocked.</li> : null}</ul>{moreB}
      <h2>Holding others up ({b.holding.length})</h2>
      <ul className="list">{holding.map((x) => <li key={x.key} className="item col"><span><Task t={x} /> <span className="muted">· {x.status}</span></span><span className="muted">Others waiting: <Waits list={x.waiting} /></span></li>)}{!b.holding.length ? <li className="item muted">Nothing is holding others up.</li> : null}</ul>{moreH}
      <h2><StatePill k="missing">Missing details</StatePill> {needAll.length} {needAll.length === 1 ? 'task needs' : 'tasks need'} details</h2>
      {needAll.length ? <p className="lead">{tasksN(b.missing.length)} counted as Missing info in the bar{b.alsoMissing.length ? '; ' + tasksN(b.alsoMissing.length) + ' already counted as Blocked or In progress' : ''}.</p> : null}
      <ul className="list">{need.map((x) => <li key={x.key} className="item col"><span><Task t={x} /> <span className="muted">· {x.status}</span></span><span className="muted">{x.text}</span></li>)}{!needAll.length ? <li className="item muted">No task is missing details.</li> : null}</ul>{moreM}
    </div>
  );
}

function Plan({ v }) {
  const p = v.plan;
  const [openKey, setOpenKey] = useState(null);
  const [rows, moreR] = useMore(p.rows, 12);
  const holdsText = (r) => (r.holdsUp.length ? tasksN(r.holdsUp.length) : 'Nothing');
  return (
    <div className="stack">
      <h2>{p.movesHeader}</h2>
      <p className="lead">Every open task in the order to do it, with the score right after each move. Nothing in Jira changes. Ready starts at {p.readyAt}%{p.readyAfter ? '; the release is Ready after move ' + p.readyAfter : ''}.</p>
      <div className="table-wrap">
        <table className="codes plan-table">
          <thead><tr>{p.columns.map((c) => <th key={c} scope="col">{c}</th>)}</tr></thead>
          <tbody>
            {rows.map((r) => {
              const isOpen = openKey === r.key;
              return (
                <React.Fragment key={r.key}>
                  <tr className={isOpen ? 'open' : ''}>
                    <td className="num-col" data-label="Order">{r.order}</td>
                    <td className="desc" data-label="Task"><button type="button" className="row-btn" aria-expanded={isOpen} aria-controls={'d-' + r.key} onClick={() => setOpenKey(isOpen ? null : r.key)}><span>{r.verb} <Task t={r} /></span></button></td>
                    <td data-label="Status"><StatePill k={r.stateKey}>{r.status}</StatePill></td>
                    <td className="pct-col" data-label="Score after this">{r.scoreAfter != null ? <span className="pill pct" style={/** @type {any} */ ({ '--c': r.color })}>{r.scoreAfter}%</span> : <span className="muted">No change</span>}{r.readyHere ? <span className="yn yes"> Ready</span> : null}</td>
                    <td data-label="Holds up">{holdsText(r)}</td>
                  </tr>
                  {isOpen ? <tr className="expand" id={'d-' + r.key}><td colSpan={p.columns.length}>{r.why ? r.why + '. ' : ''}{r.outside ? 'Outside this release. ' : r.owner ? 'Owner: ' + r.owner + '. ' : 'No owner yet. '}{r.holdsUp.length ? 'Holds up ' + r.holdsUp.join(', ') + '. ' : ''}{r.fastest === 'Yes' ? 'Part of the fastest way to Ready.' : 'Needed later, after the fastest way to Ready.'}</td></tr> : null}
                </React.Fragment>
              );
            })}
            {!p.rows.length ? <tr><td colSpan={p.columns.length} className="muted">Nothing left to do.</td></tr> : null}
          </tbody>
        </table>
      </div>{moreR}
    </div>
  );
}

function Fold({ title, children, start = false }) {
  const [open, setOpen] = useState(start);
  return (
    <section className="card group">
      <button type="button" className="group-head" aria-expanded={open} onClick={() => setOpen((x) => !x)}><span className="sec-title">{title}</span><span className="muted right" aria-hidden="true">{open ? '▾' : '▸'}</span></button>
      {open ? <div className="sec-body">{children}</div> : null}
    </section>
  );
}

const Entry = ({ d }) => (
  <div className="decision">
    <div className="decision-title">{d.title}</div>
    {d.lines.map((l, i) => <div key={i} className="brief">{l}</div>)}
  </div>
);

/** One task's notes in the decision log, under its Jira key and summary. */
function TaskNotes({ g, start }) {
  const [open, setOpen] = useState(start);
  return (
    <div className="code-group">
      <button type="button" className="group-head" aria-expanded={open} onClick={() => setOpen((x) => !x)}>
        <Task t={g} /><span className="muted right">{g.decisions.length}</span>
      </button>
      {open ? g.decisions.map((d) => <Entry key={d.id} d={d} />) : null}
    </div>
  );
}

function DecisionSection({ sec, start }) {
  const [open, setOpen] = useState(start);
  const groups = sec.groups || [];
  const [shown, more] = useMore(groups, 20);
  const count = (sec.items || []).length + groups.reduce((m, g) => m + g.decisions.length, 0);
  return (
    <div className="section">
      <button type="button" className="group-head section-head" aria-expanded={open} onClick={() => setOpen((x) => !x)}>
        <span className="sec-title">{sec.title}</span><span className="muted right">{count} {count === 1 ? 'note' : 'notes'}</span>
      </button>
      {open ? (
        <>
          {(sec.items || []).map((d) => <Entry key={d.id} d={d} />)}
          {shown.map((g, i) => <TaskNotes key={g.key} g={g} start={start && i === 0} />)}
          {more}
          {!count ? <div className="muted brief">None yet.</div> : null}
        </>
      ) : null}
    </div>
  );
}

function Decisions({ v }) {
  return <div className="stack">{v.decisions.sections.map((sec, i) => <DecisionSection key={sec.key} sec={sec} start={i === 0} />)}</div>;
}

function Why({ v }) {
  const w = v.why;
  const [reasons, more] = useMore(w.reasons, 12);
  return (
    <div className="stack">
      <h2>What lowers the score</h2>
      <ul className="list">{reasons.map((r, i) => <li key={i} className="item col"><Task t={r} /><span className="muted">{r.reason}</span></li>)}{!w.reasons.length ? <li className="item muted">Nothing lowers the score.</li> : null}</ul>{more}
      <p className="lead">Strictness is {w.strictness.label}: Ready starts at {w.strictness.ready}%, and Ship with caveats starts at {w.strictness.caveats}%.</p>
      <Fold title="Decision log"><Decisions v={v} /></Fold>
    </div>
  );
}

const PANELS = { overview: Overview, blockers: Blockers, plan: Plan, why: Why };

const FILE = '__file__';

function App() {
  const [versions, setVersions] = useState(null);
  const [version, setVersion] = useState(null);
  const [preset, setPreset] = useState('standard');
  const [view, setView] = useState(null);
  const [error, setError] = useState(null);
  const [loading, setLoading] = useState(false);
  const [reloads, setReloads] = useState(0);
  const [tab, setTab] = useState(0);
  const [said, setSaid] = useState('');
  const announceNext = useRef('');
  const focusNext = useRef('');
  const up = useUpload(preset);
  const st = up.state;
  const fileState = st && st.stage === 'result' ? st : st && st.back ? st.back : null;
  const preview = fileState && (!st || st.stage !== 'busy') ? fileState.view : null;
  const shown = preview && preview.report && preview.report.total > 0 ? preview : view;

  useEffect(() => { try { const p = forgeView && forgeView.theme && forgeView.theme.enable(); if (p && p.catch) p.catch(() => {}); } catch { /* the page still works without Jira's theme */ } }, []);
  useEffect(() => {
    setError(null);
    invoke('getVersions').then((res) => { const list = Array.isArray(res) ? res : []; setVersions(list); if (list.length) setVersion((cur) => cur || list[0].name); })
      .catch((e) => setError(e?.message || 'Could not load releases.'));
  }, [reloads]);
  useEffect(() => {
    if (!version) return;
    setLoading(true); setError(null);
    invoke('getReleaseView', { version, preset }).then((res) => setView(res)).catch((e) => setError(e?.message || 'Could not load this release.')).finally(() => setLoading(false));
  }, [version, preset, reloads]);
  // Tell screen readers the new call after Approve, or when Strictness or Release changes the score.
  useEffect(() => {
    if (!announceNext.current || !shown || !shown.overview || loading) return;
    setSaid(announceNext.current + ' ' + shown.overview.line.text);
    announceNext.current = '';
  }, [shown, loading]);
  // Move focus where the person expects it after the page changes (Upload after Cancel or Close preview).
  useEffect(() => {
    if (!focusNext.current) return;
    const el = document.querySelector(focusNext.current);
    if (el) { el.focus(); focusNext.current = ''; }
  });

  const checking = st && st.stage === 'check';
  const hide = st && ['check', 'busy'].includes(st.stage);
  const p = PRESETS.find((x) => x.value === preset);
  const tabs = shown && shown.tabs ? shown.tabs : [];
  const Panel = tabs[tab] ? PANELS[tabs[tab].key] : null;
  const has = shown && shown.report && shown.report.total > 0 && !hide;
  const backToUpload = () => { setTab(0); focusNext.current = '.upload-btn'; };
  const upload = {
    open: up.open,
    error: st && st.stage === 'error' ? st : null,
    dismiss: () => { up.close(); focusNext.current = '.upload-btn'; },
  };
  const choosePreset = (value) => {
    if (value === preset) return;
    const label = PRESETS.find((x) => x.value === value).label;
    setPreset(value);
    if (preview) up.rebuild(value).then((v) => { if (v) setSaid('Strictness set to ' + label + ': ' + v.overview.line.text); }).catch(() => {});
    else announceNext.current = 'Strictness set to ' + label + ':';
  };
  const chooseRelease = (value) => {
    if (value === FILE) return;
    const r = (versions || []).find((x) => x.name === value);
    announceNext.current = 'Showing ' + (r ? r.label || r.name : value) + ':';
    if (preview) up.close();
    setVersion(value);
  };
  const approve = async () => { announceNext.current = 'Scored the file.'; await up.approve(); };
  return (
    <main className="page">
      <header className="top">
        <h1>ReadyToShip</h1>
        <div className="controls">
          <label className="ctl">Release
            <select value={preview ? FILE : version || ''} onChange={(e) => chooseRelease(e.target.value)} disabled={!versions || (!versions.length && !preview) || checking}>
              {preview ? <option value={FILE}>From file: {fileState.read.name}</option> : null}
              {(versions || []).map((x) => <option key={x.name} value={x.name}>{x.label || x.name}</option>)}
            </select>
          </label>
          <div className="seg-ctl" role="group" aria-label="Strictness" aria-describedby="strict-hint">
            <span className="ctl-label">Strictness</span>
            {PRESETS.map((x) => <button type="button" key={x.value} className={'btn' + (preset === x.value ? ' on' : '')} aria-pressed={preset === x.value} disabled={checking} onClick={() => choosePreset(x.value)}>{x.label}</button>)}
          </div>
          <button type="button" className="btn ghost" disabled={checking} onClick={() => setReloads((n) => n + 1)}>Refresh</button>
        </div>
        <p id="strict-hint" className="hint strict-hint">Strictness sets the bar: {p.label} means Ready starts at {p.ready}% and Ship with caveats at {p.caveats}%.{checking ? ' Finish or cancel the check to change it.' : ''}</p>
      </header>
      <div className="sr-only" aria-live="polite" aria-atomic="true" data-testid="announce">{said}</div>
      {error ? <section className="card error" role="alert"><div>{error}</div><button type="button" className="btn" onClick={() => setReloads((n) => n + 1)}>Try again</button></section> : null}
      {versions && !versions.length && !has ? <section className="card"><div>No releases yet. Create a version in Jira and add issues to it, or upload a task file.</div><div className="upload-row"><UploadButton onFile={upload.open} error={upload.error} onDismiss={upload.dismiss} /></div></section> : null}
      {st && st.stage === 'busy' ? <UploadBusy state={st} /> : null}
      {checking ? <UploadCheck state={st} onEdit={up.edit} onAdd={up.add} onApprove={approve} onClose={() => { up.close(); backToUpload(); }} /> : null}
      {preview && !hide ? <UploadBanner state={fileState} onClose={() => { up.close(); announceNext.current = 'Back to your Jira release:'; backToUpload(); }} /> : null}
      {!view && !preview && !error && (!versions || versions.length) && !hide ? <section className="card"><div className="muted" role="status">Loading…</div></section> : null}
      {!preview && view && view.report && view.report.total === 0 && !hide ? <section className="card"><div>No issues in this release ({view.release.version}). Add issues to it, then Refresh.</div><div className="upload-row"><UploadButton onFile={upload.open} error={upload.error} onDismiss={upload.dismiss} /></div></section> : null}
      {has ? (
        <div className={'area' + (loading && !preview ? ' is-loading' : '')}>
          <ScoreCard v={shown} />
          <ChatCard key={preview ? 'file-' + fileState.file : 'jira-' + shown.release.version} report={shown.report} preset={shown.release.preset} best={shown.best} />
          <Tabs tabs={tabs} current={tab} onSelect={setTab} />
          <div className="panel" role="tabpanel" id={'panel-' + tabs[tab].key} aria-labelledby={'tab-' + tabs[tab].key} tabIndex={0}>
            <p className="lead">{tabs[tab].about}</p>
            {Panel ? <Panel v={shown} upload={upload} /> : null}
          </div>
        </div>
      ) : null}
    </main>
  );
}

createRoot(document.getElementById('root')).render(<App />);
