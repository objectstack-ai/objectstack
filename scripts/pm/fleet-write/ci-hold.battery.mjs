// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * fleet-write/ci-hold.battery — the cases of `ci-hold.mjs`, run by `dispatch.mjs --self-test`. Offline: a fake GitHub
 * whose jobs wait as long as a script over the wall clock says, and the relay's real sender in front of it.
 */

import { GO_FIRST_LABEL, GROUPS, GROUP_EVERY_MS, HELD_LABEL, LAG_MS, SLOT_MS, enough, judgeSlots, medianWait, slotAt, waitsOf, waitsUntil } from './ci-hold.mjs';
import { RELAY_REPO } from './ops.mjs';
import { SERVICE_EVENT_TYPE, STATUS_NAME, ANSWER_APP, SAYS, answerName, statusId } from './service-route.mjs';

const MINUTE = 60_000;
/** Five minutes past the full hour: slot 0 is 12:50 to 13:00. */
const NOW = Date.UTC(2026, 11, 25, 13, 5);
/** In group 0, so the group adds nothing to a case that is not about groups. */
const PULL = GROUPS * 1000;
const CARD = 77;
/** A card that is always there and always p1. */
const URGENT = 78;
const READY = { op: 'pr_ready', pull: PULL };

export async function ciHoldBattery({ t, main, packRequest, send, exitForResult, EXIT_CI_HELD, EXIT_OK, SESSION, SESSION_ENV, TOKEN, paceFor, writeActions }) {
  /** `waits`: minutes a job waited, per slot, newest first; the last one stands for every older slot, `null` for no run. */
  const github = ({ waits = [0.1], pull = {}, cardLabels = [], cardState = 'open', cardStatus = 200, files = ['packages/core/src/a.ts'], down = () => false, service = false, takes = 'comment, labels_add, labels_remove' } = {}) => {
    const it = { dispatched: [], reads: [] };
    const runs = new Map();
    const waitIn = (from) => { const i = Math.round((slotAt(0, NOW).from - from) / SLOT_MS); return waits[Math.min(i, waits.length - 1)]; };
    it.fetch = async (url, init) => {
      const u = new URL(url);
      const path = u.pathname.replace(`/repos/${RELAY_REPO}`, '');
      const answer = (status, json) => ({ status, headers: new Headers(), json: async () => json });
      if (init?.method === 'POST') { it.dispatched.push(JSON.parse(init.body)); return answer(204, null); }
      it.reads.push(path);
      if (down(path)) return answer(503, { message: 'down' });
      if (path === `/issues/${CARD}` && cardStatus === 0) throw new Error('no answer');
      if (path === `/issues/${CARD}` && cardStatus !== 200) return answer(cardStatus, { message: 'no card' });
      if (path === `/issues/${URGENT}`) return answer(200, { labels: [{ name: 'priority:p1' }] });
      if (path === `/issues/${CARD}`) return answer(200, { state: cardState, labels: cardLabels.map((name) => ({ name })) });
      if (path.endsWith('/files')) { const from = (Number(u.searchParams.get('page')) - 1) * 100; return answer(200, files.slice(from, from + 100).map((filename) => ({ filename }))); }
      if (path.startsWith('/pulls/')) return answer(200, { number: Number(path.slice(7)), draft: true, labels: [], body: `Fixes #${CARD}`, head: { ref: 'claude/x', repo: { full_name: RELAY_REPO } }, ...pull });
      if (path === '/actions/workflows/lint.yml/runs') {
        const from = Date.parse(u.searchParams.get('created').split('..')[0]);
        if (waitIn(from) === null) return answer(200, { workflow_runs: [] });
        runs.set(from, waitIn(from));
        return answer(200, { workflow_runs: [{ id: from, conclusion: 'success' }] });
      }
      const [, run] = /^\/actions\/runs\/(\d+)\/jobs$/.exec(path) ?? [];
      if (run) {
        const created = Number(run);
        const job = { status: 'completed', runner_id: 9, created_at: new Date(created).toISOString(), started_at: new Date(created + runs.get(created) * MINUTE).toISOString() };
        return answer(200, { jobs: Array(8).fill(job) });
      }
      if (path === '/actions/runs') return answer(200, { workflow_runs: it.dispatched.map(({ client_payload: { request_id: id } }) => ({ id: 1, display_title: `fleet-write ${id}`, status: 'completed', conclusion: 'success' })) });
      if (path.endsWith('/check-runs')) {
        const name = u.searchParams.get('check_name');
        const sent = it.dispatched.some(({ client_payload: { request_id: id } }) => answerName(id) === name);
        const status = { external_id: statusId(SAYS.writing, NOW), output: { text: `takes: ${takes}` } };
        if (service && (name === STATUS_NAME || sent)) return answer(200, { check_runs: [{ id: 2, name, app: { slug: ANSWER_APP }, status: 'completed', conclusion: name === STATUS_NAME ? 'neutral' : 'success', ...(name === STATUS_NAME ? status : { output: { title: 'written', summary: '' } }) }] });
        return answer(200, { check_runs: [] });
      }
      return answer(404, { message: 'Not Found' });
    };
    return it;
  };
  const stroke = async (script, { actions = [READY], repo = RELAY_REPO, pace = paceFor() } = {}) => {
    const it = github(script);
    const logs = [];
    const packed = packRequest({ repo, session: SESSION, actions, now: () => NOW });
    const deps = { fetch: it.fetch, token: TOKEN, pace, now: () => NOW, sleep: async () => {}, log: (line) => logs.push(line), env: {} };
    const result = await send(packed.payload, deps);
    const events = it.dispatched.map(({ event_type: event, client_payload: { actions: sent } }) => [event, sent.map(({ op }) => op).join()]);
    return { ...result, exit: exitForResult(result), events, reads: it.reads, logs: logs.join('\n') };
  };
  const BUSY = { waits: [4] };
  const slots = (...medians) => medians.map((median, i) => ({ ...slotAt(i, NOW), median, jobs: 8 }));
  const state = (...medians) => judgeSlots(slots(...medians), NOW).state;

  // ── the numbers
  t('held at 3 minutes and not at 2.9', [state(3, 0.1, 0.1), state(2.9, 0.1, 0.1)], ['held', 'free']);
  t('⭐ let go after TWO readings under 1 minute, not after one, and a reading between the two numbers changes nothing', [state(0.5, 4), state(0.5, 2, 0.5, 4), state(2, 2, 4), state(0.5, 0.5, 4), state(1, 1, 4)], ['held', 'held', 'held', 'opening', 'held']);
  t('…and once let go, a middling reading does not hold again; a new one at the upper number does', [state(2, 0.5, 0.5, 4), state(3.5, 0.5, 0.5, 4)], ['opening', 'held']);
  t('⭐ no reading in the newest 30 minutes lets go, however busy it was before; 20 minutes without one do not', [state(null, null, null, 9), state(null, null, 9)], ['no-reading', 'held']);
  const release = judgeSlots(slots(0.5, 0.5, 4), NOW);
  const goes = [...Array(GROUPS).keys()].map((group) => waitsUntil(PULL + group, release, release.openedAt));
  t('⭐ letting go in groups: one at once, then one more every 5 minutes, by the pull\'s number', goes.map((at) => (at === null ? 0 : (at - release.openedAt) / GROUP_EVERY_MS)), [0, 1, 2, 3, 4, 5]);
  t('…a group whose time has come goes, and after the last one nothing is held', [waitsUntil(PULL + 1, release, release.openedAt + GROUP_EVERY_MS), judgeSlots(slots(0.5, 0.5, 0.5, 0.5, 0.5, 4), NOW).state], [null, 'free']);
  t('a held pull is told the earliest time that can come true: two calm readings from now, one when one is in', [waitsUntil(PULL, judgeSlots(slots(4), NOW), NOW), waitsUntil(PULL, judgeSlots(slots(0.5, 4), NOW), NOW)], [slotAt(0, NOW).to + 2 * SLOT_MS + LAG_MS, slotAt(0, NOW).to + SLOT_MS + LAG_MS]);
  t('the replay reads no further than it must: one busy slot, five calm ones, three empty ones', [enough(slots(4), NOW), enough(slots(0.1, 0.1, 0.1), NOW), enough(slots(0.1, 0.1, 0.1, 0.1, 0.1), NOW), enough(slots(null, null), NOW), enough(slots(null, null, null), NOW)], [true, false, true, false, true]);
  const from = new Date(NOW - 5 * MINUTE).toISOString();
  t('a job\'s wait: started less created; one still queued has waited until now; one that never got a runner is none', waitsOf([{ status: 'completed', runner_id: 3, created_at: from, started_at: new Date(NOW - 4 * MINUTE).toISOString() }, { status: 'queued', runner_id: 0, created_at: from }, { status: 'completed', runner_id: 0, created_at: from, started_at: from }], NOW), [1, 5]);
  t('the median of an even and an odd count, and none of fewer than 5 jobs', [medianWait([9, 1, 2, 4, 3, 8]), medianWait([5, 1, 9, 2, 3]), medianWait([9, 9, 9, 9])], [3.5, 3, null]);

  // ── one stroke, through the real sender
  const LANDING = [{ op: 'comment', issue: PULL, body: 'a verdict' }, READY, { op: 'automerge_enable', pull: PULL }];
  const held = await stroke(BUSY, { actions: LANDING });
  t('⭐ a landing while CI is busy: held whole, nothing dispatched, exit 12, and the reading is in the answer', [held.state, held.exit, held.events, held.detail.includes('4.0 minutes')], ['held', EXIT_CI_HELD, [], true]);
  t('…while CI is not busy it goes, as one dispatch', [(await stroke({}, { actions: [READY] })).events.length, (await stroke({})).exit], [1, EXIT_OK]);
  const update = [{ op: 'pr_update_branch', pull: PULL, expected_head_sha: 'a'.repeat(40) }];
  t('a branch update of a ready pull is held; of a draft it is not', [(await stroke({ ...BUSY, pull: { draft: false } }, { actions: update })).state, (await stroke(BUSY, { actions: update })).state], ['held', 'success']);
  const queue = await stroke({ ...BUSY, pull: { draft: false } }, { actions: [READY, { op: 'automerge_enable', pull: PULL }] });
  t('⭐ a ready pull entering the merge queue is never held, and no job list is read for it', [queue.state, queue.reads.some((path) => path.includes('lint.yml'))], ['success', false]);
  const passes = async (script) => (await stroke({ ...BUSY, ...script })).state;
  t('⭐ exempt: a p0 or p1 card, the label on the pull itself, a change to CI, the maintainer\'s word, the Version Packages pull', [await passes({ cardLabels: ['priority:p0'] }), await passes({ cardLabels: ['priority:p1'] }), await passes({ pull: { labels: [{ name: 'priority:p1' }] } }), await passes({ files: ['a.ts', '.github/workflows/ci.yml'] }), await passes({ pull: { labels: [{ name: GO_FIRST_LABEL }] } }), await passes({ pull: { head: { ref: 'changeset-release/main', repo: { full_name: RELAY_REPO } } } })], Array(6).fill('success'));
  t('…and what only looks like one is held: a p2 card, a document about CI, a fork\'s branch of the version pull\'s name', [await passes({ cardLabels: ['priority:p2'] }), await passes({ files: ['docs/.github/workflows/ci.yml'] }), await passes({ pull: { head: { ref: 'changeset-release/main', repo: { full_name: 'someone/objectstack' } } } })], Array(3).fill('held'));
  t('⭐ unreadable run lists, job lists or the pull itself hold nothing', [await passes({ down: (path) => path.includes('lint.yml') }), await passes({ down: (path) => path.endsWith('/jobs') }), await passes({ down: (path) => path.startsWith('/pulls/') })], Array(3).fill('success'));
  const unread = await stroke({ ...BUSY, down: (path) => path.startsWith('/issues/') });
  t('⭐ a card or a file list that cannot be read lets the pull go too, and the log says which', [unread.state, unread.logs.includes(`its card #${CARD} could not be read`), await passes({ down: (path) => path.endsWith('/files') })], ['success', true, 'success']);
  const cardAnswers = async (...statuses) => Promise.all(statuses.map((cardStatus) => passes({ cardStatus })));
  t('⭐ a card that is not there (404, 410) is no urgent card: the pull is held', await cardAnswers(404, 410), ['held', 'held']);
  t('…while no answer, a 5xx, and an answer that refuses the reader (401, 403, 429) say nothing about the card: the pull goes', await cardAnswers(0, 500, 503, 401, 403, 429), Array(6).fill('success'));
  t('…and beside a card that is not there, a p1 card and a change to CI still let the pull go', [await passes({ cardStatus: 404, pull: { body: `Fixes #${CARD}\nFixes #${URGENT}` } }), await passes({ cardStatus: 404, files: ['scripts/ci/x.mjs'] })], ['success', 'success']);
  const IN_WORK = ['priority:p1', 'pm:dispatched'];
  const names = async (body, script = {}) => passes({ cardLabels: IN_WORK, pull: { body }, ...script });
  const linesOf = async (...bodies) => Promise.all(bodies.map((body) => names(body)));
  t('⭐ exempt as well: a pull that names its p1 card on a line of its own, `Refs` or `Part of`, a note in brackets allowed, beside another card too', await linesOf(`Refs #${CARD}`, `Text.\r\n\r\nRefs: #${CARD}\r\n\r\nMore.`, `Part of #${CARD} (run 3, the card stays open)`, `Fixes #90\nPart of #${CARD}`, `Refs #90\nRefs #${CARD}.`), Array(5).fill('success'));
  t('⛔ …a mention in a sentence, in code or under another word does not count: the pull is held', await linesOf(`This Refs #${CARD} only in passing`, `Refs #${CARD} and more`, `- see Refs #${CARD}`, `\`\`\`\nRefs #${CARD}\n\`\`\``, `\`Refs #${CARD}\``, `See #${CARD}`, `#${CARD}`), Array(7).fill('held'));
  t('⛔ …nor does a named card that is closed, that nobody works on, or that is not urgent', [await names(`Refs #${CARD}`, { cardState: 'closed' }), await names(`Refs #${CARD}`, { cardLabels: ['priority:p1', 'pm:queue'] }), await names(`Refs #${CARD}`, { cardLabels: ['priority:p2', 'pm:dispatched'] })], Array(3).fill('held'));
  t('…while a named card answers as a delivered one where it cannot be read, or is not there', [await names(`Refs #${CARD}`, { cardStatus: 503 }), await names(`Refs #${CARD}`, { cardStatus: 404 }), await passes({ cardLabels: ['priority:p1'], cardState: 'closed' })], ['success', 'held', 'success']);
  const many = Array(100).fill('a.ts');
  t('…and a change to CI is found past the first 100 files; 101 files without one are held', [await passes({ files: [...many, 'scripts/ci/x.mjs'] }), await passes({ files: [...many, 'b.ts'] })], ['success', 'held']);
  t('another repository and another op wait for nothing', [(await stroke(BUSY, { repo: 'objectstack-ai/cloud' })).state, (await stroke(BUSY, { actions: [{ op: 'pr_draft', pull: PULL }] })).state], ['success', 'success']);

  // ── the mark
  const marked = await stroke({ ...BUSY, service: true });
  t('⭐ the held mark goes on through the service, and the answer is still held', [marked.state, marked.events], ['held', [[SERVICE_EVENT_TYPE, 'labels_add']]]);
  const HELD = { labels: [{ name: HELD_LABEL }] };
  t('…once: a pull that carries it is not marked again', (await stroke({ ...BUSY, service: true, pull: HELD })).events, []);
  t('…and comes off after the stroke went through', (await stroke({ service: true, takes: 'pr_ready, labels_remove', pull: HELD })).events, [[SERVICE_EVENT_TYPE, 'pr_ready'], [SERVICE_EVENT_TYPE, 'labels_remove']]);
  const unmarked = await stroke({ pull: HELD });
  t('…with no service writing it is left as it is, said in one line, and never queues for a runner', [unmarked.state, unmarked.events.length, unmarked.logs.includes('the held mark was not updated')], ['success', 1, true]);
  // A budget of one write an hour: the stroke or an earlier one takes it, and the mark is refused.
  const spent = () => { const pace = paceFor(); return { ...pace, env: { ...pace.env, OS_PM_WRITE_HOURLY_MAX: '1' } }; };
  const landed = await stroke({ service: true, takes: 'pr_ready, labels_remove', pull: HELD }, { pace: spent() });
  t('⭐ a mark the write throttle refuses never decides the answer: a stroke that landed is still exit 0', [landed.state, landed.exit, landed.events.length, landed.logs.includes('the write throttle refused it')], ['success', EXIT_OK, 1, true]);
  const pace = spent();
  await stroke({}, { pace });
  const late = await stroke({ ...BUSY, service: true }, { pace });
  t('…and a held one is still exit 12', [late.state, late.exit, late.events, late.logs.includes('the write throttle refused it')], ['held', EXIT_CI_HELD, [], true]);

  // ── the command line
  const it = github(BUSY);
  const [out, err] = [[], []];
  const [log, error] = [console.log, console.error];
  console.log = (line) => out.push(String(line));
  console.error = (line) => err.push(String(line));
  let code;
  try {
    code = await main(['--repo', RELAY_REPO, '--actions-file', writeActions([READY]), '--json'], { env: { GITHUB_TOKEN: TOKEN, [SESSION_ENV]: SESSION }, send: { fetch: it.fetch, pace: paceFor(), now: () => NOW, sleep: async () => {} } });
  } finally {
    [console.log, console.error] = [log, error];
  }
  const said = err.join('\n');
  t('⭐ the seat reads that nothing was sent, when to send it again and what is never held; `--json` carries the same', [code, said.includes('HELD BACK') && said.includes('Nothing of this stroke was written') && said.includes('2026-12-25T13:23Z') && said.includes(GO_FIRST_LABEL), JSON.parse(out.join('')).held], [EXIT_CI_HELD, true, [{ op: 'pr_ready', pull: PULL, until: '2026-12-25T13:23:00.000Z' }]]);
}
