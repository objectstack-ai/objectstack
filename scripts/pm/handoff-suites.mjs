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
 *   not-carried  the repository carries neither suite (below). Nothing is consulted and nothing is judged.
 *
 * ## Only a repository that CARRIES the two suites is judged
 *
 * `Test Core` and `Test UI` are the names of objectstack-ai/objectstack's `ci.yml` aggregates. Another governed
 * repository publishes no check run of either name, ever (objectstack-ai/hotcrm's `ci.yml` jobs are `Test shard N`
 * and `Build and Test (22.x)`, read 2026-12-23), so judging the suites there would refuse every hand-off for good and
 * silence the rows that ask for one. `HANDOFF_SUITES_REPOS` is the ONE list, as `LAND_DOGFOOD_BATTERY_REPOS` is for
 * the dogfood battery in `label-write.mjs`: a reading that is handed a `repo` outside it answers `not-carried`, and
 * the three readers then time the hand-off by its records alone, draft or ready, as they did before the suites were
 * read. `handoffSuitesMet` is the question they ask: `green`, or `not-carried`. A `repo` that does not read as
 * `owner/name`, and a reading handed none, is judged: fail-closed. A repository whose CI gains the two aggregates
 * joins the list in the pull that adds them.
 *
 * ## A due hand-off that is still a draft
 *
 * Where the suites are carried, a pull whose ACCEPT and same-head PASS stand and which nobody marked ready is
 * handed to nobody and runs neither suite: it would wait without a word. `dueDraftHandoffLine` is the sentence for
 * it, H43's draft clause in `check-half-states.mjs` (the sweep, and the `now H43` line of `label-write.mjs
 * --handoff`). It also names a draft handed over under the rule before this one, which carries `pm:awaiting-merge`
 * or a pending request to an approver: a person who merges from there merges code neither suite has read. The remedy
 * is one flip, `pr_ready` — once the door's own records check has passed. This reading asks nothing about an approval,
 * so the sentence says what a draft that already carries an authorized one is owed: `--land`, not the hand-off. The patrol's `due` is the newest ACCEPT and
 * the newest same-head PASS; the door asks more of both (an ACCEPT newer than the head; a PASS at its tier, signed,
 * with no open finding). So the sweep's sentence sends its reader to `--handoff --dry-run` first, and to the flip only
 * when that refusal is the draft one; the door prints the clause, with the bare flip, only past its records check.
 */

/** The two required aggregates a person's merge waits for, by their check-run names (ci.yml `test-gate`, `test-ui-gate`). */
export const HANDOFF_SUITES = Object.freeze(['Test Core', 'Test UI']);

/**
 * The repositories whose CI publishes both aggregates (header: only a repository that carries the two suites is
 * judged), matched case-insensitively. ⛔ Never add one that has no check run of BOTH names on a ready pull. The two
 * sentences of `check-governed-merges.mjs` that state the flip name this list in WORDS (that file's static imports
 * are governed rows, so it imports nothing from here): a repository that joins the list joins those two sentences.
 */
export const HANDOFF_SUITES_REPOS = Object.freeze(['objectstack-ai/objectstack']);

/** The six states of the reading (header). */
export const HANDOFF_SUITES_STATES = Object.freeze(['draft', 'green', 'waiting', 'red', 'unread', 'not-carried']);

/**
 * Does `repo` carry the two suites? `false` only for an `owner/name` outside `HANDOFF_SUITES_REPOS`; a value that does
 * not read as `owner/name` answers `true`, so the reading judges it — fail-closed, as `repoCarriesDogfoodBattery` is.
 * Pure.
 */
export function repoCarriesHandoffSuites(repo) {
  const slug = typeof repo === 'string' ? repo.trim().toLowerCase() : '';
  if (!/^[^/\s]+\/[^/\s]+$/u.test(slug)) return true;
  return HANDOFF_SUITES_REPOS.some((r) => r.toLowerCase() === slug);
}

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
 * The reading (header). `repo` is the pull's `owner/name`: one outside `HANDOFF_SUITES_REPOS` answers `not-carried`
 * before anything else is looked at, and none handed in is judged. `draft` is the pull's own `draft` field; `runs`
 * maps each name of `HANDOFF_SUITES` to the check-run rows of that name on the pull's CURRENT head, or to `null` when
 * that read did not answer. Pure.
 *
 * @returns {{ state: 'draft'|'green'|'waiting'|'red'|'unread'|'not-carried', suites: { name: string, state: string, said: string, id: number|null }[], short: string[] }}
 *   `short` names the suites that are not `success`, each with its word — empty on `green`, `draft` and `not-carried`.
 */
export function handoffSuitesReading({ repo, draft, runs = null } = {}) {
  if (repo !== undefined && !repoCarriesHandoffSuites(repo)) return { state: 'not-carried', suites: [], short: [] };
  if (draft === true) return { state: 'draft', suites: [], short: [] };
  if (draft !== false) return { state: 'unread', suites: [], short: ['the pull\'s draft flag was not read'] };
  const suites = HANDOFF_SUITES.map((name) => suiteReading(name, runs?.[name] ?? null));
  const short = suites.filter((s) => s.state !== 'success').map((s) => `\`${s.name}\`: ${s.said}`);
  const has = (state) => suites.some((s) => s.state === state);
  const state = has('unread') ? 'unread' : has('red') ? 'red' : short.length > 0 ? 'waiting' : 'green';
  return { state, suites, short };
}

/** Did both suites conclude `success` on a ready pull's head? Only `green` did; pure. */
export function handoffSuitesGreen(reading) {
  return reading?.state === 'green';
}

/**
 * Is the hand-off's test side met — the question the door and both rows ask? `green`, or `not-carried`: a repository
 * with neither suite has no test side to wait for (header). Anything else, an absent reading included, is not. Pure.
 */
export function handoffSuitesMet(reading) {
  return reading?.state === 'green' || reading?.state === 'not-carried';
}

/**
 * What the owning seat does next, in one sentence, for a reading that is not met (and '' for one that is). The door
 * prints it in its refusal, and H43's draft clause prints the `draft` one as its remedy. Pure.
 */
export function handoffSuitesNextStep(reading) {
  const short = (reading?.short ?? []).join('; ');
  if (handoffSuitesMet(reading)) return '';
  if (reading?.state === 'draft') {
    return 'mark it ready (relay `pr_ready`) so that both suites run on this head, and hand it over once both conclude `success`; ⛔ ready is all that opens here — no queue and no auto-merge before the authorized approval';
  }
  if (reading?.state === 'waiting') return `wait for the ready run to finish (${short}) and hand it over once both conclude \`success\``;
  if (reading?.state === 'red') return `${short} — convert it back to draft BEFORE the fix is pushed, fix it, have it reviewed again, then mark it ready again`;
  return `read the head's check runs again (${short || 'nothing was read'}) — NOT MEASURED is never a pass`;
}

/**
 * H43's draft clause (header: a due hand-off that is still a draft): the finding sentence, or `null`. Every input is
 * handed in, so this file still imports nothing:
 *
 *   due        the hand-off's records stand — the seat's ACCEPT and a same-head PASS (`h43HandoffReading`'s `due`).
 *   suites     `handoffSuitesReading`'s answer. Only `draft` can fire: a ready pull is the door's and H43's own
 *              business, and `not-carried`, `unread` and an absent reading are quiet.
 *   bounce     `h48BounceReading`'s answer. `bounced` is quiet — a pull sent back for changes is fixed and reviewed
 *              again before it is marked ready; `unread` and an absent reading leave the row standing, and it says so.
 *   labelled   the pull carries the hand-off's label. `requested` are the approvers with a pending review request.
 *              Either one says the draft was handed to a person under the rule before this one.
 *   what       the caller's words for the pull and its two records, the row's opening clause.
 *   checked    the caller is the door and its own records check has passed: the remedy is the flip. Anywhere else
 *              (the sweep) `due` is the patrol's reading, and the remedy is the dry run first (header).
 *
 * Bound, stated in the sentence: a pull converted back to draft for a red on this same head reads the same from here
 * until its fix is pushed (the head then moves and the PASS no longer names it). Pure.
 */
export function dueDraftHandoffLine({ due = false, suites = undefined, bounce = undefined, labelled = false, requested = [], label = 'pm:awaiting-merge', what = 'its hand-off is due on the records', checked = false } = {}) {
  if (due !== true || suites?.state !== 'draft' || bounce?.state === 'bounced') return null;
  const asked = [...requested].filter(Boolean);
  const handed = [labelled ? `the \`${label}\` label` : '', asked.length > 0 ? `a pending review request to ${asked.map((a) => `\`${a}\``).join(', ')}` : ''].filter(Boolean);
  const handedClause =
    handed.length > 0
      ? ` ⭐ It already carries ${handed.join(' and ')}: it was handed to a person as a DRAFT, under the rule before this one, and a person who merges past the ruleset from there merges code neither suite has read.`
      : '';
  const bounceClause =
    bounce?.state === 'clear'
      ? ''
      : ' ⚠️ Whether the pull was sent back for changes since its PASS was NOT read here (the submitted-review page): a pull sent back is fixed and reviewed again first, so read that before the flip.';
  return (
    `${what} — and it is still a DRAFT. A draft runs neither \`${HANDOFF_SUITES.join('\` nor \`')}\`, so it is handed to nobody ` +
    '(`label-write.mjs --handoff` refuses it) and no other row asks anyone anything: until its owning seat marks it ready, it waits without a word.' +
    handedClause +
    (checked === true
      ? ' Remedy: '
      : ' Remedy: run `label-write.mjs --issue PR --handoff --dry-run` on it first, and flip only when its refusal is the draft one — this row reads the newest ACCEPT ' +
        'and the newest same-head PASS, and the door asks more of both (an ACCEPT newer than the head; a PASS at its tier, signed, with no open finding), ' +
        'so on any other refusal that refusal is what is owed, never the flip. The flip: ') +
    `${handoffSuitesNextStep({ state: 'draft' })}.` +
    ' If an authorized approval is already on record, it is owed `label-write.mjs --issue PR --land` instead, which marks it ready and arms it.' +
    ' Bound, stated: a pull converted back to draft for a red on this same head reads the same from here until its fix is pushed — there the fix is owed, not the flip.' +
    bounceClause +
    ' Report-only patrol INPUT, not a verdict and not a gate.'
  );
}
