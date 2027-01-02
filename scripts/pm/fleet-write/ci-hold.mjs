// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * fleet-write/ci-hold — while runners are scarce, a stroke that would start a pull request's full test run waits.
 *
 * The sender in `dispatch.mjs` asks `ciHold` before it sends anything. This file owns the numbers, the reading,
 * the exempt cases and the words of the answer; `.claude/skills/pm-dispatch/references/landing-operations.md` states
 * the rule for a seat.
 *
 * ## What is held
 *
 * On the board repository only: `pr_ready` on a draft, and `pr_update_branch` on a pull that is ready. Those two start
 * `Test Core` and `Test UI`. A draft's branch update runs what any push to a draft runs, and `pr_ready` on a pull that is
 * ready starts nothing, so both pass. `automerge_enable` on a green pull is never held.
 *
 * ⛔ A stroke is held WHOLE: a landing's comment, its `automerge_enable` and everything else in it wait with the
 * `pr_ready`, and nothing of it is written. The seat keeps the stroke and sends the same command again.
 *
 * Exempt: a pull that delivers a `priority:p0` or `priority:p1` card, or carries such a label itself; one that names such
 * a card on a line of its own, `Refs #N` or `Part of #N`, while the card is open and `pm:dispatched` (one pull of several
 * on a card delivers nothing by its words, and is just as urgent); one that changes a file under `CI_PATHS` (a repair of
 * CI); the Version Packages pull; one that carries `GO_FIRST_LABEL`, which a seat adds on the maintainer's word and the
 * maintainer can add by hand.
 *
 * ## The reading: GitHub's own history, so nothing has to publish or remember it
 *
 * One reading is the median wait for a runner over one `SLOT_MS` of wall-clock time: the jobs of the newest
 * `RUNS_PER_SLOT` runs of `READING_WORKFLOW` created in it, each job's `started_at` less its `created_at`. That workflow
 * runs on every push to a pull and on every merge group, on the same runners as the tests, and most of its jobs wait for
 * no other job. A job still queued counts with the time it has waited so far. A slot is read `LAG_MS` after it ends, and
 * `LAG_MS` is `HOLD_AT_MIN`, so a job that has waited long enough to matter is always seen as one.
 *
 * Every seat reads the same slots, so every seat gets the same answer, and no runner, no service and no stored state is
 * part of it. `judgeSlots` replays them from the oldest to the newest:
 *
 *   - a median of `HOLD_AT_MIN` or more: held;
 *   - `CALM_IN_A_ROW` readings in a row under `GO_BELOW_MIN`: let go, from the moment the last of them can be read;
 *   - anything between changes nothing.
 *
 * ⛔ No reading in the newest `NO_READING_SLOTS` slots (30 minutes) lets everything go. A broken reading must not stop
 * the fleet, so an unread slot counts as no reading, and a pull passes when it, its card or its files cannot be read. A
 * card that GitHub says is not there (`NO_SUCH_CARD`) was read: it is no urgent card, and the pull waits like any other.
 * Every other answer without the card's labels says nothing about the card, so the pull passes: none at all, a 5xx, and
 * a 401, 403 or 429, which refuse the reader (its token, its rights, its rate).
 *
 * ## Letting go in groups
 *
 * The group is the pull's number modulo `GROUPS`, and one group more may go every `GROUP_EVERY_MS`. A pull that comes new
 * in that time waits for its group too.
 *
 * ## The trace
 *
 * `HELD_LABEL` goes on a pull when its stroke is held, and comes off after a stroke of it went through. So a waiting pull
 * whose seat has gone can be found, and the label's timeline says how often and how long pulls were held. It is best
 * effort: written only while the always-on service takes it (a marker must not queue for a runner), and never part of
 * the answer.
 *
 * ⛔ No seat can turn the hold off for itself: `GO_FIRST_LABEL` is the one way past it, and everybody can see it.
 */

import { RELAY_REPO } from './ops.mjs';
import { VERSION_PR_HEAD_REF } from './version-pr-runs.mjs';

const MINUTE = 60_000;

/** The numbers, here and nowhere else. First values: the card asks to read them after a week. */
export const HOLD_AT_MIN = 3;
export const GO_BELOW_MIN = 1;
export const CALM_IN_A_ROW = 2;
export const SLOT_MS = 10 * MINUTE;
export const LAG_MS = HOLD_AT_MIN * MINUTE;
export const NO_READING_SLOTS = 3;
export const GROUPS = 6;
export const GROUP_EVERY_MS = 5 * MINUTE;
/** How far back the replay looks before it takes "not held" as where it began. */
export const MAX_SLOTS = 12;
export const RUNS_PER_SLOT = 2;
/** Fewer jobs than this are no reading. */
export const MIN_JOBS = 5;

export const READING_WORKFLOW = 'lint.yml';
export const HELD_OPS = Object.freeze(['pr_ready', 'pr_update_branch']);
export const HELD_LABEL = 'ci:held';
export const GO_FIRST_LABEL = 'ci:go-first';
export const FIRST_LABELS = Object.freeze(['priority:p0', 'priority:p1']);
const IN_WORK_LABEL = 'pm:dispatched';
/** A line that is a relation and nothing else, a note in brackets after it allowed: `Part of #7 (run 3, the card stays open)`. */
const RELATION_LINE = /^[ \t]*(?:Refs|Part[ -]of)[ \t]*:?[ \t]*#(\d+)[ \t]*(?:\([^()]*\))?[ \t]*\.?[ \t]*\r?$/gim;
/** GitHub's answers for a card number that was never given out, and for a card that was deleted. */
const NO_SUCH_CARD = Object.freeze([404, 410]);
export const CI_PATHS = Object.freeze(['.github/workflows/', '.github/actions/', 'scripts/ci/']);
/** GitHub lists at most 3,000 files of a pull. */
const FILE_PAGE = 100;
const FILE_PAGES = 30;

const clock = (ms) => `${new Date(ms).toISOString().slice(0, 16)}Z`;
const labelsOf = (item) => (item?.labels ?? []).map((label) => label?.name ?? label);

/** Slot `i` counted back from the newest one that can be read at `nowMs`; the same slots for every reader. Pure. */
export function slotAt(i, nowMs) {
  const to = Math.floor((nowMs - LAG_MS) / SLOT_MS) * SLOT_MS - i * SLOT_MS;
  return { from: to - SLOT_MS, to };
}

/** Minutes each job waited for a runner. One that never got a runner (skipped, or cancelled first) is not counted. Pure. */
export function waitsOf(jobs, nowMs) {
  return jobs.flatMap((job) => {
    const created = Date.parse(job?.created_at);
    const started = job?.status === 'queued' ? nowMs : job?.runner_id > 0 ? Date.parse(job.started_at) : NaN;
    return Number.isFinite(created) && Number.isFinite(started) ? [Math.max(0, started - created) / MINUTE] : [];
  });
}

/** The median wait, or `null` when there are too few jobs for a reading. Pure. */
export function medianWait(waits) {
  if (waits.length < MIN_JOBS) return null;
  const sorted = [...waits].sort((a, b) => a - b);
  const half = sorted.length >> 1;
  return sorted.length % 2 === 1 ? sorted[half] : (sorted[half - 1] + sorted[half]) / 2;
}

const noReading = (slots) => slots.length >= NO_READING_SLOTS && slots.slice(0, NO_READING_SLOTS).every(({ median }) => median === null);

/** Whether older slots can no longer change the answer: a busy one, no reading, or a calm stretch that let every group go. Pure. */
export function enough(slots, nowMs) {
  const calm = ({ median } = {}) => median !== null && median < GO_BELOW_MIN;
  return slots.length >= MAX_SLOTS || noReading(slots) || slots.at(-1)?.median >= HOLD_AT_MIN
    || slots.some((slot, i) => slots.length >= i + CALM_IN_A_ROW && slots.slice(i, i + CALM_IN_A_ROW).every(calm) && slot.to + LAG_MS + (GROUPS - 1) * GROUP_EVERY_MS <= nowMs);
}

/**
 * The state now, from slots given newest first: `{ state, openedAt, calm }`. `held`; `opening`, let go at `openedAt`, one
 * group after another; `free`; or `no-reading`, which holds nothing. Pure.
 */
export function judgeSlots(slots, nowMs) {
  if (noReading(slots) || slots.every(({ median }) => median === null)) return { state: 'no-reading', openedAt: null, calm: 0 };
  let held = false;
  let openedAt = null;
  let calm = 0;
  for (const { median, to } of [...slots].reverse()) {
    if (median === null) continue;
    calm = median < GO_BELOW_MIN ? calm + 1 : 0;
    if (median >= HOLD_AT_MIN) {
      held = true;
      openedAt = null;
    } else if (held && calm >= CALM_IN_A_ROW) {
      held = false;
      openedAt = to + LAG_MS;
    }
  }
  if (held) return { state: 'held', openedAt: null, calm };
  return openedAt !== null && nowMs < openedAt + (GROUPS - 1) * GROUP_EVERY_MS ? { state: 'opening', openedAt, calm } : { state: 'free', openedAt, calm };
}

/** When this pull may go: `null`, now; or the earliest instant, which more busy readings move back. Pure. */
export function waitsUntil(pull, { state, openedAt, calm }, nowMs) {
  const group = (pull % GROUPS) * GROUP_EVERY_MS;
  if (state === 'opening') return openedAt + group > nowMs ? openedAt + group : null;
  return state === 'held' ? slotAt(0, nowMs).to + (CALM_IN_A_ROW - calm) * SLOT_MS + LAG_MS + group : null;
}

/** Read slots, newest first, until the answer is known. `get(path)` answers `{ status, json }`. */
export async function readSlots({ get, nowMs }) {
  const slots = [];
  while (!enough(slots, nowMs)) {
    const { from, to } = slotAt(slots.length, nowMs);
    // `created` takes both ends, so a slot stops a second short of the next.
    const created = encodeURIComponent(`${new Date(from).toISOString()}..${new Date(to - 1000).toISOString()}`);
    const listed = await get(`/repos/${RELAY_REPO}/actions/workflows/${READING_WORKFLOW}/runs?per_page=10&created=${created}`);
    // A run cancelled by a newer push has few jobs that ever met a runner.
    const runs = (listed.json?.workflow_runs ?? []).filter(({ conclusion }) => conclusion !== 'cancelled').slice(0, RUNS_PER_SLOT);
    const pages = await Promise.all(runs.map(({ id }) => get(`/repos/${RELAY_REPO}/actions/runs/${id}/jobs?per_page=100`)));
    const waits = waitsOf(pages.flatMap(({ json }) => json?.jobs ?? []), nowMs);
    slots.push({ from, to, jobs: waits.length, median: medianWait(waits) });
  }
  return slots;
}

/** The held op's pull starts a full test run, as far as the pull's own answer says. Pure. */
export const startsTests = (op, pull) => (op === 'pr_ready' ? pull?.draft === true : pull?.draft === false);

const firstLabel = (item) => labelsOf(item).find((name) => FIRST_LABELS.includes(name));

/**
 * Why this pull is never held, or `null`. It reads cards and files, so it is asked only for a pull that would be held. One
 * that cannot be read is a reason too: a broken read must not hold the very pull that is exempt. One that is not there is
 * none, and the pull's other cards and its files are still asked.
 */
async function exemption(pull, get) {
  if (labelsOf(pull).includes(GO_FIRST_LABEL)) return `it carries \`${GO_FIRST_LABEL}\``;
  if (pull.head?.ref === VERSION_PR_HEAD_REF && pull.head?.repo?.full_name === RELAY_REPO) return 'it is the Version Packages pull';
  if (firstLabel(pull)) return `it carries \`${firstLabel(pull)}\``;
  // Loaded here: that module's imports lead back to `dispatch.mjs`, and the service's bundle has no use for it.
  const [{ deliveredCardsAtStrongest }, { stripMarkdownCode }] = await Promise.all([import('../record-recognisers.mjs'), import('../check-half-states.mjs')]);
  const delivered = deliveredCardsAtStrongest(pull).cards;
  const named = [...stripMarkdownCode(pull.body).matchAll(RELATION_LINE)].map(([, card]) => Number(card));
  for (const card of new Set([...delivered, ...named])) {
    const { status, json } = await get(`/repos/${RELAY_REPO}/issues/${card}`);
    if (NO_SUCH_CARD.includes(status)) continue;
    if (!Array.isArray(json?.labels)) return `its card #${card} could not be read`;
    const label = firstLabel(json);
    if (label && (delivered.includes(card) || (json.state === 'open' && labelsOf(json).includes(IN_WORK_LABEL)))) return `its card #${card} is \`${label}\``;
  }
  for (let page = 1; page <= FILE_PAGES; page++) {
    const { json: files } = await get(`/repos/${RELAY_REPO}/pulls/${pull.number}/files?per_page=${FILE_PAGE}&page=${page}`);
    if (!Array.isArray(files)) return 'its files could not be read';
    const file = files.find(({ filename }) => CI_PATHS.some((path) => filename?.startsWith(path)));
    if (file) return `it changes CI (\`${file.filename}\`)`;
    if (files.length < FILE_PAGE) break;
  }
  return null;
}

/**
 * Whether this stroke waits: `{ held, marked, lines, why }`. `held` lists `{ pull, op, until, marked }` per held pull;
 * `marked` lists the pulls that carry `HELD_LABEL` and are not held now; `lines` are for the seat's log.
 */
export async function ciHold(payload, { get, now = Date.now }) {
  const none = { held: [], marked: [], lines: [], why: null };
  const asked = payload.repo === RELAY_REPO ? payload.actions.filter(({ op }) => HELD_OPS.includes(op)) : [];
  if (asked.length === 0) return none;
  const lines = [];
  const pulls = new Map();
  for (const { pull } of asked) if (!pulls.has(pull)) pulls.set(pull, (await get(`/repos/${RELAY_REPO}/pulls/${pull}`)).json);
  const marked = [...pulls].filter(([, pull]) => labelsOf(pull).includes(HELD_LABEL)).map(([number]) => number);
  const starting = asked.filter(({ op, pull }) => startsTests(op, pulls.get(pull)));
  if (starting.length === 0) return { ...none, marked };

  const nowMs = now();
  const slots = await readSlots({ get, nowMs });
  const judged = judgeSlots(slots, nowMs);
  if (judged.state === 'no-reading') lines.push(`no reading of the wait for a runner in the last ${(NO_READING_SLOTS * SLOT_MS) / MINUTE} minutes, so nothing is held back.`);
  const held = [];
  for (const { op, pull } of starting) {
    const until = waitsUntil(pull, judged, nowMs);
    if (until === null) continue;
    const exempt = await exemption(pulls.get(pull), get);
    if (exempt) lines.push(`runners are scarce, and #${pull} goes all the same: ${exempt}.`);
    else held.push({ op, pull, until, marked: marked.includes(pull) });
  }
  const read = slots.filter(({ median }) => median !== null);
  const worst = read.find(({ median }) => median >= HOLD_AT_MIN) ?? read[0];
  const why = worst && `a job waited ${worst.median.toFixed(1)} minutes for a runner (median of ${worst.jobs} jobs, ${clock(worst.from)} to ${clock(worst.to)})${judged.state === 'opening' ? `; the wait is short again since ${clock(judged.openedAt)}, and the pulls go in ${GROUPS} groups, ${GROUP_EVERY_MS / MINUTE} minutes apart` : ''}`;
  return { held, marked: held.length > 0 ? [] : marked, lines, why };
}

/** What a tool prints for a held stroke. */
export function heldText({ held, why }, tool, exit) {
  return (
    `${tool}: HELD BACK — ${held.map(({ op, pull }) => `\`${op}\` #${pull}`).join(', ')} would start a full test run, and CI is busy: ${why}.\n` +
    `  Nothing of this stroke was written. Keep it, and send the SAME command again at ${clock(Math.max(...held.map(({ until }) => until)))} or later; it says so again if CI is still busy.\n` +
    `  The stroke waits whole: a pull in it that is never held can go now, in a stroke of its own.\n` +
    `  Never held: a pull of a p0 or p1 card (\`Fixes\`, or \`Refs\` or \`Part of\` on a line of its own while the card is open and \`pm:dispatched\`), a change to CI, the Version Packages pull, and one with the label \`${GO_FIRST_LABEL}\` (add it on the maintainer's word alone). Exit ${exit}.`
  );
}

/** The strokes that keep `HELD_LABEL` true: on every pull held for the first time, off every marked one that went through. */
export function markers({ held, marked }) {
  const on = [...new Set(held.filter((row) => !row.marked).map(({ pull }) => pull))];
  return [...on.map((issue) => ({ op: 'labels_add', issue, labels: [HELD_LABEL] })), ...marked.map((issue) => ({ op: 'labels_remove', issue, labels: [HELD_LABEL] }))];
}
