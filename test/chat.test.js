import { test } from 'node:test';
import { detailSplit } from '../src/engine/status.js';
import { verdictLine } from '../src/engine/readiness.js';
import assert from 'node:assert/strict';
import { assessRelease } from '../src/engine/assess.js';
import { planPathToGreen, simulateRelease } from '../src/engine/simulate.js';
import { SCENARIOS, SCENARIO_IDS } from './scenarios.js';
import {
  CHAT_START, FACES, FACE_KEYS, answerQuestion, buildChatContext, chatReducer, isComplete, matchIntent, normalizeQuestion, quickQuestions, restingFace, suggestNext,
} from '../src/engine/chat.js';

const assess = (id) => { const sc = SCENARIOS[id]; return assessRelease(sc.issues, { now: sc.now, projectKey: sc.project, version: sc.version }); };
const REPORT = Object.fromEntries(SCENARIO_IDS.map((id) => [id, assess(id)]));
const CTX = Object.fromEntries(SCENARIO_IDS.map((id) => [id, buildChatContext(REPORT[id])]));
const ask = (id, q) => answerQuestion(CTX[id], q);
const intent = (id, q) => matchIntent(q, CTX[id]).intent;

// The easy release after its best plan (both moves): Ready, nothing blocked, but two tasks still open (so not Complete).
const easyPlan = planPathToGreen(REPORT.easy);
const EASY_READY = simulateRelease(REPORT.easy, easyPlan.scenario).after;
const EASY_READY_CTX = buildChatContext(EASY_READY);
// The easy release with every task finished: Ready, nothing blocked, nothing open. (Every task is required, so Complete needs all of them done.)
const EASY_DONE = simulateRelease(REPORT.easy, { complete: REPORT.easy.issues.filter((a) => a.statusCategory !== 'done').map((a) => a.key) }).after;
const EASY_DONE_CTX = buildChatContext(EASY_DONE);

test('faces: six faces with the requested emoji and labels', () => {
  assert.deepEqual(FACE_KEYS, ['available', 'reading', 'thinking', 'responding', 'waiting', 'complete']);
  assert.deepEqual(FACE_KEYS.map((k) => FACES[k].emoji), ['🤗', '🥸', '🤔', '😁', '🙂', '🤑']);
  assert.deepEqual(FACE_KEYS.map((k) => FACES[k].label), ['Available', 'Reading', 'Thinking', 'Responding', 'Your turn', 'Complete']);
});

test('quick buttons: exactly the 3 that matter now, with real keys, for launch, easy and hard', () => {
  assert.deepEqual(quickQuestions(CTX.launch), ["What's holding up LNCH-14?", 'How do we reach Ready?', 'What if I finish LNCH-11?']);
  assert.deepEqual(quickQuestions(CTX.easy), ["What's holding up EASY-5?", 'How do we reach Ready?', 'What if I finish EASY-3?']);
  assert.deepEqual(quickQuestions(CTX.hard), ["What's holding up HARD-112?", 'How do we reach Ready?', 'What if I finish HARD-102?']);
  for (const id of SCENARIO_IDS) {
    const qs = quickQuestions(CTX[id]);
    assert.ok(qs.length <= 3, id);
    for (const q of qs) assert.ok(/[A-Z][A-Z0-9]+-\d+/.test(q) || q === 'How do we reach Ready?', id + ' ' + q);
  }
});

test('quick buttons: a finished release drops the blocker and Ready buttons and fills from the next most important', () => {
  const qs = quickQuestions(EASY_READY_CTX);
  assert.equal(qs.length, 3);
  assert.ok(!qs.includes('How do we reach Ready?'));
  assert.ok(!qs.some((q) => q.startsWith("What's holding up")));
  assert.deepEqual(qs, ['What if I finish EASY-5?', 'What if I finish EASY-6?', 'What blocks EASY-5?']);
});

test('intent matching: every button label goes to its intent', () => {
  const labels = quickQuestions(CTX.launch);
  assert.deepEqual(labels.map((q) => intent('launch', q)), ['blocking', 'howfar', 'whatif']);
  assert.deepEqual(['What should I do next?', 'Why this score?', "What's blocking us?", 'Top 3 priorities', 'What if I finish LNCH-11?', 'How far from Ready?', 'Summary'].map((q) => intent('launch', q)), ['next', 'why', 'blocking', 'top3', 'whatif', 'howfar', 'summary']);
});

test('intent matching: typed wording, case and punctuation do not matter', () => {
  assert.equal(normalizeQuestion("  What's   BLOCKING us?! "), "what's blocking us");
  for (const q of ['what next', 'WHAT SHOULD I DO NEXT', 'what do I do now?']) assert.equal(intent('launch', q), 'next', q);
  for (const q of ['why this score', 'explain the score', 'why is it 55?']) assert.equal(intent('launch', q), 'why', q);
  for (const q of ['whats blocking us', 'what is blocking us', 'what are the blockers', 'what blocks LNCH-12']) assert.equal(intent('launch', q), 'blocking', q);
  for (const q of ['top 3', 'top three priorities', 'top-3 priorities']) assert.equal(intent('launch', q), 'top3', q);
  for (const q of ['how far from ready', 'how far are we from Ready?', 'how close are we']) assert.equal(intent('launch', q), 'howfar', q);
  for (const q of ['summary', 'give me a summary', 'sum it up']) assert.equal(intent('launch', q), 'summary', q);
  assert.equal(intent('launch', 'what if I finish LNCH-12'), 'whatif');
  assert.equal(intent('launch', 'what happens if we finish lnch-12'), 'whatif');
});

test('intent matching: issue keys are found, any case, and keep their order', () => {
  const m = matchIntent('what blocks lnch-12 and LNCH-14?', CTX.launch);
  assert.equal(m.intent, 'blocking');
  assert.deepEqual(m.keys, ['LNCH-12', 'LNCH-14']);
  assert.equal(matchIntent('LNCH-12', CTX.launch).intent, 'task');
  assert.equal(matchIntent('summary of LNCH-12', CTX.launch).intent, 'task');
  assert.equal(matchIntent('what blocks LNCH-12', CTX.launch).keys[0], 'LNCH-12');
});

test('intent matching: words like TOP-3 or STEP-1 are not task keys', () => {
  const m = matchIntent('top-3 priorities', CTX.launch);
  assert.deepEqual(m.keys, []);
  assert.deepEqual(m.unknownKeys, []);
});

test('intent matching: unknown and empty questions never guess', () => {
  for (const q of ['tell me a joke', 'what is the weather', 'asdf qwerty', 'who won the game']) assert.equal(intent('launch', q), 'unknown', q);
  for (const q of ['', '   ', '??', null, undefined]) assert.equal(intent('launch', q), 'empty', String(q));
});

test('unknown questions get a polite reply that lists what the chat can answer', () => {
  const a = ask('launch', 'tell me a joke');
  assert.equal(a.intent, 'unknown');
  assert.equal(a.needsInput, true);
  assert.match(a.text, /^I can't answer that one yet\./);
  for (const q of quickQuestions(CTX.launch)) assert.ok(a.text.includes(q), q);
  assert.match(a.text, /type a task key, like LNCH-11/);
});

test('a key that is not in the release is reported, not guessed', () => {
  const a = ask('launch', 'what blocks ZZZ-9');
  assert.equal(a.intent, 'notfound');
  assert.match(a.text, /^I can't find ZZZ-9 in this release\./);
  assert.equal(a.needsInput, true);
  const w = ask('launch', 'what if I finish ZZZ-9');
  assert.equal(w.intent, 'notfound');
  assert.deepEqual(w.followUps, ['What if I finish LNCH-11?', 'What if I finish LNCH-12?']);
});

test('what-if with no task asks which one (a missing input) and offers two buttons', () => {
  const a = ask('launch', 'what if I finish');
  assert.equal(a.intent, 'whatif');
  assert.equal(a.needsInput, true);
  assert.match(a.text, /^Which task\?/);
  assert.equal(a.followUps.length, 2);
});

test('launch: suggestion and every number match the engine (55, Ship with caveats, LNCH-11/12/13)', () => {
  const r = REPORT.launch;
  assert.equal(r.score, 55);
  assert.equal(r.verdict.label, 'Ship with caveats');
  assert.deepEqual(r.priorities.slice(0, 3).map((p) => p.key), ['LNCH-11', 'LNCH-12', 'LNCH-13']);
  assert.equal(suggestNext(CTX.launch).text, 'Do this first: LNCH-11, finish the release build and install it on test devices. 2 tasks are stuck waiting on it, and finishing it raises the score from 55% to 58%.');
  assert.match(ask('launch', 'What should I do next?').text, /^Do this first: LNCH-11, finish the release build and install it on test devices\. 2 tasks are stuck waiting on it, and finishing it raises the score from 55% to 58%\.\nIt is number 1 in the do-first order, and its status is Not started\.\nFinishing it moves LNCH-12, LNCH-13 forward\./);
  assert.match(ask('launch', 'Why this score?').text, /^Not yet: 55%\. Unblock 10 tasks to ship with caveats\.\n6 of 21 tasks are done\./);
  assert.match(ask('launch', 'Top 3 tasks').text, /1\. LNCH-11 .*\n2\. LNCH-12 .*\n3\. LNCH-13 /);
  assert.match(ask('launch', 'Summary').text, /^LNCH 2.0.0\nNot yet: 55%\. Unblock 10 tasks to ship with caveats\.\n6 of 21 tasks done\./);
  assert.match(ask('launch', 'How far from Ready?').text, /^You are at 55%\. Ready starts at 80%\./);
  assert.match(ask('launch', "What's blocking us?").text, /^10 tasks are held up by 14 unfinished tasks\. Biggest first:\n- LNCH-11 - .* holds up LNCH-12, LNCH-13\./);
});

test('launch: the Summary split numbers are the same ones the engine reports', () => {
  const r = REPORT.launch;
  const text = ask('launch', 'summary').text;
  for (const s of detailSplit(r.issues).filter((x) => x.count)) assert.ok(text.includes(s.label + ': ' + s.count + (s.count === 1 ? ' task' : ' tasks') + ' · ' + s.pct + '%'), s.label);
  assert.ok(text.includes(r.done + ' of ' + r.total + ' tasks done'));
});

test('launch: what-if answers equal a direct engine run', () => {
  const r = REPORT.launch;
  const direct = simulateRelease(r, { complete: ['LNCH-11'] });
  const a = ask('launch', 'what if I finish LNCH-11');
  // The what-if sentence is the shared verdict sentence for the new score, the same one the main line uses.
  assert.ok(a.text.startsWith('If you finish LNCH-11, the score goes from ' + direct.before.score + '% to ' + direct.after.score + '%. ' + verdictLine(direct.after).text), a.text);
  assert.ok(!/\(Ship with caveats\)/.test(a.text), 'no label that disagrees with the verdict sentence');
  assert.match(a.text, /Unblocked: LNCH-12, LNCH-13\./);
  assert.match(a.text, /Nothing in Jira changes\.$/);
  const b = ask('launch', 'what if I finish LNCH-12');
  assert.match(b.text, /^If you finish LNCH-12, the score goes from 55% to 62%\. Not yet: 62%\. Unblock \d+ tasks? to ship with caveats\.\nTo finish LNCH-12, LNCH-11 has to be finished first\./);
});

test('launch: what blocks LNCH-12 comes from the task links', () => {
  const t = ask('launch', 'what blocks LNCH-12').text;
  assert.equal(t, 'LNCH-12 - Load the sample data for testing is waiting on:\n- LNCH-11 - Finish the release build and install it on test devices\nLNCH-12 holds up LNCH-14 - Write the support instructions; LNCH-16 - Record the walkthrough video (under 5 minutes, with captions); LNCH-15 - Capture 2-3 real screenshots.');
});

test('launch: How do we reach Ready? shows the same best path as step 6 What-If', () => {
  const t = ask('launch', 'How do we reach Ready?').text;
  assert.match(t, /^You are at 55%\. Ready starts at 80%\.\nBest path to 100%:\nFinish 15 tasks, in this order \(15 moves\)\.\n1\. Finish LNCH-11, score after this: 58%/);
  assert.match(t, /And 7 more moves, ending at 100%\.\nReady after move 14: 98% with nothing blocked\.$/);
  assert.ok(!/to reach Ready \(89\)/.test(t), t);
});

test('easy: 67 and the two moves reach 76 then 87 (Ready)', () => {
  assert.equal(REPORT.easy.score, 67);
  assert.match(ask('easy', 'why this score').text, /^Not yet: 67%\. Unblock 2 tasks to ship with caveats\./);
  assert.equal(suggestNext(CTX.easy).text, 'Do this first: EASY-3, update onboarding copy. 1 task is stuck waiting on it, and finishing it raises the score from 67% to 76%.');
  assert.match(ask('easy', 'how far from ready').text, /Ready starts at 80%\.\nBest path to 100%:\n1\. Finish EASY-3, score after this: 76%\n2\. Finish EASY-4, score after this: 87%\n3\. Finish EASY-5, score after this: 93%\n4\. Finish EASY-6, score after this: 100%/);
  assert.match(ask('easy', 'what if I finish EASY-4').text, /^If you finish EASY-4, the score goes from 67% to 75%\. Not yet: 75%\. Unblock 1 task to ship with caveats\./);
  assert.equal(EASY_READY.score, 87);
  assert.equal(EASY_READY.verdict.key, 'ready');
});

test('hard: 38 / Hold and the top priority is HARD-102', () => {
  assert.equal(REPORT.hard.score, 38);
  assert.equal(suggestNext(CTX.hard).text, 'Do this first: HARD-102, Auth: build the API. 5 tasks are stuck waiting on it, and finishing it raises the score from 38% to 40%.');
  assert.match(ask('hard', 'why this score').text, /^Not yet: 38%\. Reach 55% and unblock 38 tasks to ship with caveats\.\n8 of 52 tasks are done\./);
  assert.match(ask('hard', 'summary').text, /^HARD 5\.0\.0\nNot yet: 38%\. Reach 55% and unblock 38 tasks to ship with caveats\./);
  assert.match(ask('hard', 'how far from ready').text, /You are at 38%\. Ready starts at 80%\./);
  assert.match(ask('hard', "what's blocking us").text, /HARD-102 - Auth: build the API holds up HARD-112/);
});

test('answers: the same question always gives the same answer, and are short and plain', () => {
  for (const id of SCENARIO_IDS) {
    for (const q of quickQuestions(CTX[id])) {
      const a = ask(id, q);
      assert.deepEqual(a, ask(id, q));
      assert.ok(a.lines.length >= 1 && a.lines.length <= 13, id + ' ' + q + ' ' + a.lines.length);
      assert.ok(a.text.length < 700, id + ' ' + q + ' ' + a.text.length);
      assert.ok(!/undefined|NaN|\[object/.test(a.text), id + ' ' + q);
    }
  }
});

test('answers: every follow-up button is a question the chat understands', () => {
  for (const id of SCENARIO_IDS) {
    const asked = [...quickQuestions(CTX[id]), 'tell me a joke', 'what if I finish', 'what blocks ' + REPORT[id].priorities[0].key, REPORT[id].priorities[0].key];
    for (const q of asked) {
      for (const f of ask(id, q).followUps) {
        const m = matchIntent(f, CTX[id]).intent;
        assert.ok(!['unknown', 'empty', 'notfound'].includes(m), id + ': ' + f);
      }
    }
  }
});

test('every task is required: the chat refuses to move any task, and no answer offers it', () => {
  for (const id of SCENARIO_IDS) {
    for (const a of REPORT[id].issues) {
      const t = ask(id, 'move ' + a.key + ' to the next release').text;
      if (t === a.key + ' is already complete.') continue;
      assert.equal(t, a.key + ' stays in this release: every task is required.', a.key);
    }
    const q = [...quickQuestions(CTX[id]), 'how far from ready', 'summary'].map((x) => ask(id, x).text).join('\n');
    assert.ok(!/move .* to the next release/i.test(q), id + ': a quick answer suggests moving a task');
  }
});

test('face machine: starts in Reading, loaded gives Available with the suggested next step', () => {
  assert.equal(CHAT_START.face, 'reading');
  const s = chatReducer(CHAT_START, { type: 'loaded', ctx: CTX.launch });
  assert.equal(s.face, 'available');
  assert.equal(s.suggestion, 'Do this first: LNCH-11, finish the release build and install it on test devices. 2 tasks are stuck waiting on it, and finishing it raises the score from 55% to 58%.');
  assert.equal(chatReducer(s, { type: 'loading' }).face, 'reading');
});

test('face machine: Reading ignores questions until the data is loaded', () => {
  const s = chatReducer(CHAT_START, { type: 'ask', text: 'summary' });
  assert.equal(s.face, 'reading');
});

test('face machine: ask -> Thinking -> Responding -> Waiting (follow-ups) or back to Available', () => {
  let s = chatReducer(CHAT_START, { type: 'loaded', ctx: CTX.launch });
  s = chatReducer(s, { type: 'ask', text: 'What should I do next?' });
  assert.equal(s.face, 'thinking');
  assert.equal(s.question, 'What should I do next?');
  s = chatReducer(s, { type: 'answer', answer: ask('launch', s.question) });
  assert.equal(s.face, 'responding');
  s = chatReducer(s, { type: 'settle' });
  assert.equal(s.face, 'waiting');
  assert.ok(s.suggestion.startsWith('Do this first: LNCH-11'));

  // an answer with no follow-ups and nothing missing returns to Available
  s = chatReducer(s, { type: 'ask', text: 'summary' });
  s = chatReducer(s, { type: 'answer', answer: ask('launch', 'summary') });
  s = chatReducer(s, { type: 'settle' });
  assert.equal(s.face, 'available');
});

test('face machine: a missing input (unknown question, what-if without a task) waits for the user', () => {
  for (const q of ['tell me a joke', 'what if I finish', '']) {
    let s = chatReducer(CHAT_START, { type: 'loaded', ctx: CTX.launch });
    s = chatReducer(s, { type: 'ask', text: q });
    s = chatReducer(s, { type: 'answer', answer: ask('launch', q) });
    s = chatReducer(s, { type: 'settle' });
    assert.equal(s.face, 'waiting', JSON.stringify(q));
  }
});

test('face machine: events out of order are ignored; clear goes back to the resting face', () => {
  const s = chatReducer(CHAT_START, { type: 'loaded', ctx: CTX.launch });
  assert.equal(chatReducer(s, { type: 'answer', answer: ask('launch', 'summary') }).face, 'available');
  assert.equal(chatReducer(s, { type: 'settle' }).face, 'available');
  const w = chatReducer(chatReducer(chatReducer(chatReducer(s, { type: 'ask', text: 'top 3' }), { type: 'answer', answer: ask('launch', 'top 3') }), { type: 'settle' }), { type: 'clear' });
  assert.equal(w.face, 'available');
  assert.equal(w.answer, null);
  assert.equal(chatReducer(s, { type: 'nonsense' }), s);
});

test('face machine: Complete when the score is Ready, nothing is blocked and no task is open', () => {
  assert.equal(isComplete(REPORT.launch), false);
  assert.equal(isComplete(REPORT.easy), false);
  assert.equal(isComplete(REPORT.hard), false);
  assert.equal(isComplete(EASY_DONE), true);
  assert.equal(restingFace(EASY_DONE), 'complete');
  const s = chatReducer(CHAT_START, { type: 'loaded', ctx: EASY_DONE_CTX });
  assert.equal(s.face, 'complete');
  assert.equal(s.suggestion, 'Every task is done. This release is Ready.');
  // after an answer the chat settles back to Complete, not Available
  let t = chatReducer(s, { type: 'ask', text: 'summary' });
  t = chatReducer(t, { type: 'answer', answer: answerQuestion(EASY_DONE_CTX, 'summary') });
  t = chatReducer(t, { type: 'settle' });
  assert.equal(t.face, 'complete');
});

test('face machine: Ready is not enough if a blocker or a task is still open', () => {
  const blocked = structuredClone(EASY_DONE);
  blocked.blockers = [{ key: 'X-1', holdsUp: ['X-2'] }];
  assert.equal(isComplete(blocked), false);
  // Ready (87) with two tasks still open is not Complete: every task is required.
  assert.equal(EASY_READY.verdict.key, 'ready');
  assert.equal(isComplete(EASY_READY), false);
  const empty = structuredClone(EASY_DONE);
  empty.total = 0;
  assert.equal(isComplete(empty), false);
});

test('face machine: the suggestion on a finished release is the engine finish line, with no task to pick', () => {
  assert.equal(suggestNext(EASY_DONE_CTX).key, null);
  assert.match(answerQuestion(EASY_DONE_CTX, 'how far from ready').text, /^You are there: 100%\. Ready starts at 80%\./);
  assert.equal(answerQuestion(EASY_DONE_CTX, "what's blocking us").text, 'Nothing is blocked right now.');
});

test('chat has no outside calls: the engine file imports only engine files', async () => {
  const { readFileSync } = await import('node:fs');
  const src = readFileSync(new URL('../src/engine/chat.js', import.meta.url), 'utf8');
  const imports = [...src.matchAll(/^import .* from '([^']+)'/gm)].map((m) => m[1]);
  assert.ok(imports.length > 0);
  assert.ok(imports.every((p) => p.startsWith('./')), imports.join(','));
  assert.ok(!/\b(fetch|XMLHttpRequest|WebSocket|invoke|requestJira)\b/.test(src));
});

test('Next line: the counts and points match the engine (tasks stuck on the top task, what-if points)', () => {
  for (const id of SCENARIO_IDS) {
    const r = CTX[id].report; // in the best path's order, the same order the page shows
    const top = r.priorities[0];
    if (!top) continue;
    const stuck = r.issues.filter((a) => a.statusCategory !== 'done' && (a.findings || []).some((f) => f.id === 'unresolved-blockers' && (f.refs || []).includes(top.key))).length;
    const inside = r.issues.some((a) => a.key === top.key);
    const sim = simulateRelease(r, inside ? { complete: [top.key] } : { resolveBlockers: [top.key] });
    const t = suggestNext(CTX[id]).text;
    if (isComplete(r)) continue;
    assert.ok(t.startsWith('Do this first: ' + top.key), id + ' ' + t);
    if (stuck === 1) assert.ok(t.includes('1 task is stuck waiting on it'), id + ' ' + t);
    else if (stuck > 1) assert.ok(t.includes(stuck + ' tasks are stuck waiting on it'), id + ' ' + t);
    else assert.ok(!t.includes('stuck'), id + ' ' + t);
    const d = sim.after.score - sim.before.score;
    if (d > 0) assert.ok(t.includes('raises the score from ' + sim.before.score + '% to ' + sim.after.score + '%'), id + ' ' + t);
    else assert.ok(t.includes('does not change the score') || t.includes('lowers'), id + ' ' + t);
  }
});

test('Next line: reads naturally with 1 task, 0 points and 0 tasks', async () => {
  const { shortTitle } = await import('../src/engine/chat.js');
  assert.equal(shortTitle('Finish the release build, deploy and install the app on the Jira site'), 'finish the release build and install the app');
  assert.equal(shortTitle('Export settings to a file'), 'export settings to a file');
  assert.equal(shortTitle('Auth: build the API'), 'Auth: build the API');
  assert.equal(suggestNext(CTX.easy).text, 'Do this first: EASY-3, update onboarding copy. 1 task is stuck waiting on it, and finishing it raises the score from 67% to 76%.');
  // 0 stuck and 0 points: build a copy of the easy release where the top task holds nothing up and adds nothing
  const c = structuredClone(CTX.easy);
  c.report = structuredClone(c.report);
  for (const a of c.r.issues) a.findings = (a.findings || []).filter((f) => f.id !== 'unresolved-blockers');
  delete c.holds; // the cached "holds up" index is worked out again from the edited copy
  const t = suggestNext(c).text;
  assert.ok(!t.includes('stuck'), t);
  assert.match(t, /^Do this first: EASY-3, update onboarding copy\. (Finishing it (raises the score from \d+% to \d+%|does not change the score|lowers the score from \d+% to \d+%)\.)?/, t);
});

test('follow-up buttons: at most 2, each understood, and never the question just answered', () => {
  for (const id of SCENARIO_IDS) {
    const asked = [...quickQuestions(CTX[id]), 'summary', 'top 3', 'why this score', 'tell me a joke', 'what if I finish', 'what blocks ' + REPORT[id].priorities[0].key, REPORT[id].priorities[0].key, 'what if I finish ZZZ-9'];
    for (const q of asked) {
      const f = ask(id, q).followUps;
      assert.ok(f.length <= 2, id + ' ' + q + ' ' + f.length);
      for (const x of f) {
        assert.notEqual(normalizeQuestion(x), normalizeQuestion(q), id + ' ' + q);
        assert.ok(!['unknown', 'empty', 'notfound'].includes(matchIntent(x, CTX[id]).intent), id + ': ' + x);
      }
    }
  }
  for (const q of quickQuestions(EASY_DONE_CTX)) assert.ok(answerQuestion(EASY_DONE_CTX, q).followUps.length <= 2);
});

test('unknown question: the reply lists the 3 buttons that are showing now', () => {
  for (const id of ['launch', 'easy', 'hard']) {
    const t = ask(id, 'tell me a joke').text;
    for (const q of quickQuestions(CTX[id])) assert.ok(t.includes(q), id + ' ' + q);
    assert.ok(!t.includes('?.'), t);
  }
});

test('chat: How do we reach Ready? lists the same moves as the What-If best path', async () => {
  const { bestPath } = await import('../src/engine/bestpath.js');
  for (const id of SCENARIO_IDS) {
    const bp = bestPath(REPORT[id]);
    const t = ask(id, 'How do we reach Ready?').text;
    if (!bp.steps.length) continue;
    assert.ok(t.includes('Best path to ' + bp.max + '%:'), id + ' ' + t);
    bp.steps.slice(0, 8).forEach((st, i) => assert.ok(t.includes((i + 1) + '. ' + st.label + ', score after this: ' + st.scoreAfter + '%'), id + ' ' + st.label));
    if (bp.steps.length > 8) assert.ok(t.includes(bp.summary), id);
  }
});
