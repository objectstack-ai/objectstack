// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * handoff-suites — the ONE reading of "may this pull request be handed to a person yet?" on its test side: is it
 * READY, and did `Test Core` and `Test UI` both conclude `success` on its current head
 * (`.claude/skills/pm-dispatch/SKILL.md` 〈路径分叉〉 ③: a person is asked only for a ready pull with both green).
 *
 * ## Why it is its own file
 *
 * Three readers time the hand-off: `label-write.mjs --handoff` (the door that makes it), and H43 and H48 in
 * `check-half-states.mjs` (the patrol rows that ask for its pieces). They read the suites HERE, so the door and the
 * rows cannot disagree about when a person is owed anything. ⛔ Never re-spell the two names or the verdict in a
 * reader.
 *
 * ⛔ No imports, no network, no I/O: rows in, a reading out, as `bounce-reading.mjs` is and for its reason (a static
 * import of `check-half-states.mjs` from here would close a module cycle with that file's top-level await). Each
 * caller reads the check runs with its own transport and hands them in.
 *
 * ## Why a draft is never handed over
 *
 * A draft pull request runs neither suite (`.github/workflows/ci.yml`, "A DRAFT DOES NOT RUN TEST CORE OR TEST UI"):
 * the four jobs are skipped, and the two aggregates publish under a name that is not the required one. So a draft's
 * head carries no check run named `Test Core` or `Test UI` at all, and a person who merges past the ruleset from
 * there merges code neither suite has read. Marking the pull ready starts both on the same head.
 *
 * ## What counts as green
 *
 * For each name in `HANDOFF_SUITES`, the NEWEST check run of exactly that name on the head — the one that started
 * last, `pr-state.mjs`'s `newestRunPerName` rule (start, then the id): a pull marked ready twice on one head carries
 * two runs of a name, and a newer run still going makes the name pending, never the older run's verdict. That run
 * must be `completed` with conclusion `success`. The names are the two AGGREGATE jobs (`test-gate`, `test-ui-gate`),
 * which run on every ready pull and conclude `success` when the path filter skips their shards or the plan is empty
 * (ci.yml, the comments on both jobs; measured on PR #43840 at head b0ce10a771: one `Test UI` run, `success`, on a
 * diff with no ui path). So a suite its path filter skips counts as green through its aggregate, and no shard is read
 * here. ⛔ Nothing else is green: no run of the name, a run in progress, `skipped`, `cancelled`, `failure`.
 *
 * ## The reading
 *
 *   draft      the pull is a draft. No check run is consulted (`runs` may be absent).
 *   green      ready, and both names read `success` on the head.
 *   waiting    ready, no name is red, and one or more has no run yet or a run still going.
 *   red        ready, and one or more names completed with a conclusion other than `success`.
 *   unread     the draft flag is not a boolean, or a name's rows were not handed in (`null`: the read failed or
 *              was cut short). NOT MEASURED, never green.
 */

/** The two required aggregates a person's merge waits for, by their check-run names (ci.yml `test-gate`, `test-ui-gate`). */
export const HANDOFF_SUITES = Object.freeze(['Test Core', 'Test UI']);

/** The five states of the reading (header). */
export const HANDOFF_SUITES_STATES = Object.freeze(['draft', 'green', 'waiting', 'red', 'unread']);

/** The newest check run among `rows` — started last, the id breaking a tie (header: what counts as green). Pure. */
export function newestSuiteRun(rows) {
  const at = (r) => String(r?.started_at ?? r?.completed_at ?? '');
  const newer = (a, b) => at(a) > at(b) || (at(a) === at(b) && Number(a?.id ?? 0) > Number(b?.id ?? 0));
  let newest = null;
  for (const r of Array.isArray(rows) ? rows : []) if (newest === null || newer(r, newest)) newest = r;
  return newest;
}

/**
 * One name's reading over the check runs of that name on the head: `{ name, state, said, id }`, `state` one of
 * `success`, `absent` (no run of the name), `pending` (the newest run is not completed), `red` (completed, not
 * `success`) or `unread` (`rows` is not a list). `said` is the word the sentence prints. Pure.
 */
export function suiteReading(name, rows) {
  if (!Array.isArray(rows)) return { name, state: 'unread', said: 'not read', id: null };
  const run = newestSuiteRun(rows.filter((r) => r?.name === name));
  if (run === null) return { name, state: 'absent', said: 'no check run of that name on the head', id: null };
  const id = Number.isInteger(run.id) ? run.id : null;
  if (run.status !== 'completed') return { name, state: 'pending', said: String(run.status ?? 'not completed'), id };
  if (run.conclusion === 'success') return { name, state: 'success', said: 'success', id };
  return { name, state: 'red', said: String(run.conclusion ?? 'no conclusion'), id };
}

/**
 * The reading (header). `draft` is the pull's own `draft` field; `runs` maps each name of `HANDOFF_SUITES` to the
 * check-run rows of that name on the pull's CURRENT head, or to `null` when that read did not answer. Pure.
 *
 * @returns {{ state: 'draft'|'green'|'waiting'|'red'|'unread', suites: { name: string, state: string, said: string, id: number|null }[], short: string[] }}
 *   `short` names the suites that are not `success`, each with its word — empty on `green` and on `draft`.
 */
export function handoffSuitesReading({ draft, runs = null } = {}) {
  if (draft === true) return { state: 'draft', suites: [], short: [] };
  if (draft !== false) return { state: 'unread', suites: [], short: ['the pull\'s draft flag was not read'] };
  const suites = HANDOFF_SUITES.map((name) => suiteReading(name, runs?.[name] ?? null));
  const short = suites.filter((s) => s.state !== 'success').map((s) => `\`${s.name}\`: ${s.said}`);
  const has = (state) => suites.some((s) => s.state === state);
  const state = has('unread') ? 'unread' : has('red') ? 'red' : short.length > 0 ? 'waiting' : 'green';
  return { state, suites, short };
}

/** Is the hand-off's test side met — ready, both suites green on the head? Only `green` is; pure. */
export function handoffSuitesGreen(reading) {
  return reading?.state === 'green';
}

/**
 * What the owning seat does next, in one sentence, for a reading that is not `green` (and '' for one that is). The
 * door prints it in its refusal; the rows do not (they stay quiet). Pure.
 */
export function handoffSuitesNextStep(reading) {
  const short = (reading?.short ?? []).join('; ');
  if (reading?.state === 'green') return '';
  if (reading?.state === 'draft') {
    return 'mark it ready (relay `pr_ready`) so that both suites run on this head, and hand it over once both conclude `success`; ⛔ ready is all that opens here — no queue and no auto-merge before the authorized approval';
  }
  if (reading?.state === 'waiting') return `wait for the ready run to finish (${short}) and hand it over once both conclude \`success\``;
  if (reading?.state === 'red') return `${short} — convert it back to draft BEFORE the fix is pushed, fix it, have it reviewed again, then mark it ready again`;
  return `read the head's check runs again (${short || 'nothing was read'}) — NOT MEASURED is never a pass`;
}
