#!/usr/bin/env node
// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.
//
// scheduled-full-run -- the three halves of the full battery's contract that
// nothing else can hold (#16467, #22998).
//
//   node scripts/ci/scheduled-full-run.mjs --check-concurrency
//   node scripts/ci/scheduled-full-run.mjs --release-gate --release-commit <sha> [--require-distance-zero] [--json]
//   node scripts/ci/scheduled-full-run.mjs --snapshot-commit --from <sha> [--json]
//   node scripts/ci/scheduled-full-run.mjs --queue-verdict --before <sha> --after <sha>
//   node scripts/ci/scheduled-full-run.mjs --push-base --after <sha>
//   node scripts/ci/scheduled-full-run.mjs --self-test
//
// Half 4 (#31519) is the probe a `push` run of ci.yml asks first: when the merge
// queue already ran every pushed commit green on its first parent, the push
// borrows that verdict and runs only what the queue never runs. See HALF 4.
//
// Half 5 (the order of 2026-12-23) names the commit a `push` run diffs from,
// now that push runs on `main` share one concurrency group and a waiting one is
// replaced by the newest push. See HALF 5.
//
// Half 3 (#22998) is the READER the full battery gained when PR and queue runs
// became the fast set: release.yml's `full-battery` job runs `--release-gate`
// before the `release` environment approval, and the publish lane refuses
// unless the newest full-battery runs of `CI` and `Lint & Type Check` at or
// before the version commit concluded `success`. See HALF 3 below.
//
// The `next` snapshot lane (ADR-0125, amendment of 2026-11-05) reads the same
// half with two additions: `--snapshot-commit` names the newest commit whose
// full battery is green ON it, and `--require-distance-zero` makes the gate
// refuse a deciding run on any ancestor. `--json` prints the verdict's
// machine-readable record (distance per workflow) on stdout, so no reader
// parses the prose lines.
//
// ## Why one file holds the first two halves
//
// `push` on `main` now tests the AFFECTED set. The thing that keeps "main is
// green" a statement about the whole workspace is the `schedule` run of
// ci.yml and lint.yml (hourly from #16467, every 4 hours since #25771). Two properties have to hold for that to be true, and
// neither is visible in the run that would be wrong:
//
//   1. THE RUN HAS TO SURVIVE. On a `schedule` event `github.event.pull_
//      request.number` is empty and `github.ref` is `refs/heads/main` -- byte-
//      identical to a push to `main`. Under the old two-segment concurrency key
//      the hourly run and the next merge shared one group with
//      `cancel-in-progress: true`, so the next merge killed the hourly run.
//      That is measured, not feared: 36 of the last 60 push runs on `main` were
//      already cancelled that way.
//
//   2. A RED ONE HAS TO BE SEEN. A scheduled run is on no PR, blocks nothing
//      and appears on no check list. `merge-queue-triage.yml` listens to
//      `workflows: [CI]` on `merge_group` only, so before this card a red
//      `Lint & Type Check` on `main` had no reader at all.
//
// Half 1 is `--check-concurrency`, a gate over the two workflow files. Half 2
// is the card the filer workflow opens, whose IDENTITY, DE-DUP and BODY are
// exported from here so they can be driven offline -- a de-dup rule that is
// only ever exercised by the live workflow is a de-dup rule that gets its first
// test the night it files its second duplicate.
//
// ⛔ Both halves fail CLOSED. The expression evaluator below throws on any
// token it does not understand rather than guessing a value, because a guess
// makes two groups compare equal or unequal for a reason nobody wrote down.

import { spawnSync } from 'node:child_process';
import { appendFileSync, existsSync, mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import process from 'node:process';
import { fileURLToPath } from 'node:url';

// The release gate's run listing reads GitHub through the ONE retry policy the
// citation gate measured and pins (#23361; see `readRuns` below). Imported,
// never copied.
// ⛔ This import puts `check-issue-citations.mjs` and its own imports in THIS
// file's load closure, and release.yml's `full-battery` job runs this file off
// a bare checkout with no install step (so does scheduled-full-run-card.yml's
// `import()`). Measured when it was added: every module in that closure
// imports only `node:*` builtins and runs nothing at load. A dependency
// added anywhere in it breaks the publish lane at load time.
import { BOARD_READ_RETRY, boardReadBudget, readBoard, readFailure } from '../check-issue-citations.mjs';
// The shard gates' reader of one cancelled job. The same bare checkout loads it,
// so the rule above holds for it too.
import { classifyCancelAnnotations } from '../check-shard-attestation.mjs';
import { EXIT_FINDINGS, EXIT_PREREQUISITE_NOT_MET } from '../import-prerequisite.mjs';
import { isEntrypoint } from '../invoked-as.mjs';
// The `Blocked-by:` reader the half-state patrol's H19 discovers targets with.
// IMPORTED, never restated: the refresh and the patrol must never disagree
// about what a marker is (see "A STALE `pm:blocked`" below).
// `directiveValues` is the same file's shared line reader, used here for the
// `Unlock-action:` key exactly as the patrol reads it.
import { blockerTargetsFor, directiveValues, h19BlockOutlivedBlocker, labelNames } from '../pm/check-half-states.mjs';

// The workflows that carry the scheduled full run (every 4 hours, #25771). Spelled as quoted repo-relative
// literals: the dispatch derivation reads a gate's path literals as the
// population it watches, so a card touching either file schedules this family.
export const WATCHED_WORKFLOWS = Object.freeze([
  '.github/workflows/ci.yml',
  '.github/workflows/lint.yml',
]);

// ---------------------------------------------------------------------------
// HALF 1 -- the concurrency key
// ---------------------------------------------------------------------------

// The top-level `concurrency.group:` line, read as TEXT rather than through a
// YAML parser on purpose: this gate has to run with no dependency beyond node,
// and the shape it reads is one scalar at a known indentation. Anchored to
// column 0 for `concurrency:` so a job-level `concurrency:` block (indented)
// cannot be mistaken for the workflow-level one.
export function readConcurrencyGroup(yamlText) {
  const lines = String(yamlText).split('\n');
  const start = lines.findIndex((line) => line === 'concurrency:');
  if (start === -1) throw new Error('no top-level `concurrency:` block');
  for (let i = start + 1; i < lines.length; i += 1) {
    const line = lines[i];
    if (/^\S/.test(line)) break; // the block ended
    const m = /^\s+group:\s*(.+?)\s*$/.exec(line);
    if (m) return m[1];
  }
  throw new Error('the top-level `concurrency:` block declares no `group:`');
}

// The top-level `concurrency.cancel-in-progress:` scalar, read the same way.
export function readCancelInProgress(yamlText) {
  const lines = String(yamlText).split('\n');
  const start = lines.findIndex((line) => line === 'concurrency:');
  if (start === -1) throw new Error('no top-level `concurrency:` block');
  for (let i = start + 1; i < lines.length; i += 1) {
    const line = lines[i];
    if (/^\S/.test(line)) break; // the block ended
    const m = /^\s+cancel-in-progress:\s*(.+?)\s*$/.exec(line);
    if (m) return m[1];
  }
  throw new Error('the top-level `concurrency:` block declares no `cancel-in-progress:`');
}

// Resolve a dotted context path. A property that is absent is the EMPTY STRING,
// which is what the runner substitutes and what makes `||` fall through.
function readPath(context, path) {
  let node = context;
  for (const segment of path.split('.')) {
    if (node === null || typeof node !== 'object' || !Object.hasOwn(node, segment)) return '';
    node = node[segment];
  }
  return node ?? '';
}

// Evaluate one `${{ ... }}` expression. Deliberately tiny, and deliberately
// LOUD about anything outside its grammar: context paths, single-quoted
// literals and whole numbers, `==` / `!=` between two of them, `&&` between
// those, and `||` between the `&&` chains (GitHub's own precedence; no
// parentheses, no functions). GitHub's `||` yields the first truthy operand and
// otherwise the last, `&&` the first falsy one and otherwise the last, and the
// empty string, `false` and `0` are falsy.
const PATH_OPERAND = /^[A-Za-z_][A-Za-z0-9_]*(\.[A-Za-z_][A-Za-z0-9_]*)*$/;
const truthy = (value) => value !== '' && value !== null && value !== undefined && value !== false && value !== 0;

function evaluateOperand(operand, context, expression) {
  if (/^'[^']*'$/.test(operand)) return operand.slice(1, -1);
  if (/^\d+$/.test(operand)) return Number(operand);
  if (PATH_OPERAND.test(operand)) return readPath(context, operand);
  throw new Error(
    `scheduled-full-run cannot evaluate the operand '${operand}' in '${expression}'. ` +
      'This evaluator refuses rather than guesses: a guessed value decides whether two ' +
      'concurrency groups compare equal, which is the whole verdict. Extend the grammar ' +
      'and add a self-test case for it.'
  );
}

// GitHub's loose equality: two strings compare without case, and two values of
// different types compare as numbers (so the string '1' equals the number 1).
function looseEqual(left, right) {
  if (typeof left === 'string' && typeof right === 'string') return left.toLowerCase() === right.toLowerCase();
  return Number(left) === Number(right);
}

function evaluateTerm(term, context, expression) {
  if (term === '') throw new Error(`empty operand in expression '${expression}'`);
  const comparison = /^(.*?[^=!\s])\s*(==|!=)\s*([^=\s].*)$/.exec(term);
  if (!comparison) return evaluateOperand(term, context, expression);
  const same = looseEqual(
    evaluateOperand(comparison[1].trim(), context, expression),
    evaluateOperand(comparison[3].trim(), context, expression)
  );
  return comparison[2] === '==' ? same : !same;
}

export function evaluateExpression(expression, context) {
  let last = '';
  for (const chain of String(expression).split('||')) {
    let value = '';
    for (const term of chain.split('&&')) {
      value = evaluateTerm(term.trim(), context, expression);
      if (!truthy(value)) break;
    }
    last = value;
    if (truthy(value)) return String(value);
  }
  return String(last ?? '');
}

// A `concurrency.group` value with its `${{ }}` holes filled in.
export function evaluateGroup(groupExpression, context) {
  return String(groupExpression).replace(/\$\{\{([^}]*)\}\}/g, (_all, inner) =>
    evaluateExpression(inner, context)
  );
}

// The event shapes the verdict below compares. Each is what the runner really
// hands a workflow for that event on THIS repo: `schedule` and
// `workflow_dispatch` on `main` carry no pull request and `refs/heads/main`,
// which is precisely why they used to collide with `push`.
//
// The RUN-VARYING fields are filled in too, from `sha` and `runId`, because the
// verdict below asks which runs of one event SHARE a group, and a context with
// no commit in it would answer that for a key that names a commit by accident
// (#25373). `run_attempt` is the string the runner hands over: '1' on a run's
// first attempt, and one more on each re-run of it. Payload keys are the ones each event really carries: only `push`
// (and a `pull_request` synchronize) has `event.after`; `schedule`,
// `workflow_dispatch` and `merge_group` have none, so a key that falls through
// `github.event.after` reaches `github.ref` on those, exactly as on the runner.
export function eventContext(
  eventName,
  { workflow = 'W', prNumber = null, ref = null, sha = 'a'.repeat(40), runId = 1, runAttempt = 1 } = {}
) {
  const pr = prNumber ?? 1;
  const refs = {
    push: 'refs/heads/main',
    schedule: 'refs/heads/main',
    workflow_dispatch: 'refs/heads/main',
    pull_request: `refs/pull/${pr}/merge`,
    merge_group: `refs/heads/gh-readonly-queue/main/pr-${pr}-${sha}`,
  };
  const events = {
    push: { ref: 'refs/heads/main', before: 'f'.repeat(40), after: sha },
    schedule: { schedule: '0 */4 * * *' },
    workflow_dispatch: { ref: 'refs/heads/main', inputs: {} },
    pull_request: { action: 'synchronize', number: pr, after: sha, pull_request: { number: pr } },
    merge_group: { action: 'checks_requested', merge_group: { head_sha: sha } },
  };
  return {
    github: {
      workflow,
      event_name: eventName,
      ref: ref ?? refs[eventName] ?? `refs/heads/${eventName}`,
      sha,
      run_id: String(runId),
      run_attempt: String(runAttempt),
      event: events[eventName] ?? {},
    },
  };
}

// The verdict. Findings are returned rather than thrown so the CLI can name all
// of them at once.
export function concurrencyVerdict(groupExpression, { workflow = 'W', cancelExpression } = {}) {
  const findings = [];
  // Two runs of each event, on two different commits with two different run
  // ids: the first and the second merge, the hour-N and hour-N+1 run.
  const FIRST = { sha: '1'.repeat(40), runId: 101 };
  const SECOND = { sha: '2'.repeat(40), runId: 102 };
  const group = (eventName, options = {}) =>
    evaluateGroup(groupExpression, eventContext(eventName, { workflow, ...FIRST, ...options }));

  const push = group('push');
  const schedule = group('schedule');
  const dispatch = group('workflow_dispatch');

  // THE assertion this gate exists for.
  if (schedule === push) {
    findings.push(
      `a \`schedule\` run and a \`push\` run share the concurrency group '${schedule}', so the next ` +
        'merge to main cancels the scheduled full run. Put `github.event_name` in the key.'
    );
  }
  if (dispatch === push) {
    findings.push(
      `a \`workflow_dispatch\` run and a \`push\` run share the concurrency group '${dispatch}', so a ` +
        'merge cancels the on-demand full run.'
    );
  }
  if (dispatch === schedule) {
    findings.push(
      `a \`workflow_dispatch\` run and a \`schedule\` run share the concurrency group '${dispatch}', so ` +
        'an on-demand full run cancels the scheduled one it was meant to pre-empt.'
    );
  }

  // PUSH RUNS ON MAIN RUN ONE AT A TIME, AND THE NEWEST ONE WAITS (the
  // maintainer's order of 2026-12-23, which replaced #25373's one group per
  // pushed commit). At that day's merge rate a run of its own for every push
  // was a fifth of all runner minutes. So the first attempts of two pushes
  // share ONE group. The group never cancels the run in progress
  // (`cancel-in-progress` is false on push, judged below), and GitHub keeps one
  // waiting run and replaces it when a newer push arrives. ⛔ A replaced push
  // is NOT left untested: the run that does start tests every commit since the
  // last push run that reached a verdict (HALF 5, `--push-base`). The two
  // changes belong together, and `pushBaseWiring` holds the second.
  const nextPush = group('push', SECOND);
  if (nextPush !== push) {
    findings.push(
      `two pushes to main land in two concurrency groups ('${push}' and '${nextPush}'), so every merge ` +
        'starts a push run of its own. First attempts of push runs share one group; the waiting ' +
        'run is replaced by the newest push, and HALF 5 widens its diff base.'
    );
  }
  // A RE-RUN STAYS OUT OF THAT GROUP. `main-push-red.mjs` re-runs the failed
  // jobs of a red push run once, and the second red files the card. In the
  // shared group the re-run would wait, the next push would replace it, and it
  // would end `cancelled`: a red `main` nobody reads. It would also replace the
  // push that was waiting. So a later attempt keys on its own commit.
  // Judged against the OTHER commit's push: a re-run in its own commit's group
  // is the per-commit shape, which only the finding above refuses.
  const rerun = group('push', { runAttempt: 2 });
  const nextRerun = group('push', { ...SECOND, runAttempt: 2 });
  if (rerun === nextPush) {
    findings.push(
      `a re-run of a push run shares the pushes' concurrency group '${rerun}', so the next merge replaces ` +
        'the waiting re-run and the second reading of a red main is cancelled. Key a push on ' +
        '`github.run_attempt == 1` before it reaches the shared segment.'
    );
  }
  if (rerun === nextRerun) {
    findings.push(`the re-runs of two different push runs share the concurrency group '${rerun}'`);
  }
  if (rerun === schedule || rerun === dispatch) {
    findings.push(`a re-run of a push run shares the concurrency group '${rerun}' with a schedule or dispatch run`);
  }

  // `cancel-in-progress`, when the caller read it: false on a push, so the run
  // in progress finishes its tests, and true on every other event, where a
  // newer run of the same pull request or the same clock replaces the stale one.
  if (cancelExpression !== undefined) {
    const cancels = (eventName, options = {}) =>
      evaluateGroup(cancelExpression, eventContext(eventName, { workflow, ...FIRST, ...options }));
    if (cancels('push') !== 'false') {
      findings.push(
        `\`cancel-in-progress\` reads '${cancels('push')}' on a push, so the next merge cancels the push run ` +
          "in progress before its tests finish. It must read false on push: `${{ github.event_name != 'push' }}`."
      );
    }
    for (const eventName of ['pull_request', 'merge_group', 'schedule', 'workflow_dispatch']) {
      if (cancels(eventName) !== 'true') {
        findings.push(`\`cancel-in-progress\` reads '${cancels(eventName)}' on \`${eventName}\`; it must stay true off push`);
      }
    }
  }

  // POSITIVE CONTROL, and it is not decoration. The cheap way to satisfy every
  // inequality above is to put something run-unique in the key --
  // `github.run_id`, `github.sha` -- which also switches `cancel-in-progress`
  // off for every OTHER event in the file. So everything that is not a push
  // must still collapse two runs onto one group: two scheduled runs at two `main`
  // heads, two on-demand runs, and two heads of the SAME pull request.
  if (group('schedule', SECOND) !== schedule) {
    findings.push('two `schedule` runs on two `main` heads do not share a group (the key is run-unique off push)');
  }
  if (group('workflow_dispatch', SECOND) !== dispatch) {
    findings.push('two `workflow_dispatch` runs do not share a group (the key is run-unique off push)');
  }
  if (group('pull_request', { prNumber: 7 }) !== group('pull_request', { prNumber: 7, ...SECOND })) {
    findings.push('two heads of one pull request do not share a group (a new push no longer cancels the stale run)');
  }
  // ...and it must still separate two different pull requests.
  if (group('pull_request', { prNumber: 7 }) === group('pull_request', { prNumber: 8 })) {
    findings.push('two different pull requests share one concurrency group (the key ignores the PR number)');
  }
  // ...and a queue build must not be cancelled by a push to main.
  if (group('merge_group') === push || group('merge_group') === nextPush) {
    findings.push('a `merge_group` build and a `push` run share one group');
  }

  return { ok: findings.length === 0, findings, groups: { push, nextPush, rerun, schedule, dispatch } };
}

// ---------------------------------------------------------------------------
// HALF 2 -- the card a red scheduled run files
// ---------------------------------------------------------------------------

// ⛔ The marker is PLAIN TEXT, never an HTML comment. This platform's body
// sanitizer is measured to eat short angle-bracket fragments, and a de-dup key
// that can be swallowed files a duplicate an hour.
//
// Both prefixes carry the watched workflow's CADENCE (#23880): the card for a
// nightly workflow must not call itself hourly. When a workflow's cadence
// CHANGES, the card already open under the old one must still be found -- by
// its old title and by its old marker -- and refreshed, never duplicated; that
// is what `CADENCE_PREDECESSORS` below is for.
const markerPrefix = (cadence) => `os-${cadence}-full-run`;
const titlePrefix = (cadence) => `${cadence} full run: red on main`;

// THE CADENCE OF EACH WATCHED WORKFLOW, by its byte-exact `name:` -- the same
// spelling `scheduled-full-run-card.yml` lists in `workflow_run.workflows`.
// CLOSED on purpose: a workflow missing here is REFUSED by `cardIdentity`,
// never defaulted, because a defaulted cadence prints the wrong one on the card
// and the card is the only reader of that run. Adding a workflow to the card's
// watched list therefore means adding its cadence here in the same change.
export const CARD_CADENCES = Object.freeze({
  CI: '4-hourly',
  'Lint & Type Check': '4-hourly',
  // ui-coverage-nightly.yml (#25924): objectui's coverage lane, nightly.
  'UI Coverage': 'nightly',
  // node-floor-nightly.yml: Test Core on the oldest Node `engines` accepts, nightly.
  'Node 22 Floor': 'nightly',
});

// THE CADENCES A CADENCE REPLACED, newest first. `CI` and `Lint & Type Check`
// ran hourly from #16467 until #25771 (maintainer ruling Q6 = C) moved both to
// every 4 hours, and the CI card open at that change (#25438) carries the
// hourly title `hourly full run: red on main (CI)` and the hourly marker
// `os-hourly-full-run-ci`. `cardIdentity` turns each predecessor into a
// `legacy` title and marker that `matchesCard` still reads, so that card is
// refreshed, never orphaned beside a duplicate. A refresh rewrites the body
// with the CURRENT marker and leaves the title alone (a title is the seat's to
// edit, and `updateIssue` writes only the body), so the old title is matched
// for as long as such a card stays open. ⛔ Never drop an entry while a card
// it names may be open.
export const CADENCE_PREDECESSORS = Object.freeze({
  '4-hourly': Object.freeze(['hourly']),
});

// The words each cadence puts in the body.
const CADENCE_WORDS = Object.freeze({
  '4-hourly': Object.freeze({
    every: 'every 4 hours',
    previous: '4 hours ago',
    about: (name) => [
      `\`${name}\` runs the FULL battery on \`main\` every 4 hours (#16467, #25771). A \`push\` run on`,
      '`main` tests only the packages the merge touched, and a merge-queue build tests only what the group',
      'contained — so this scheduled run is the only thing that says whether the WHOLE tree is green, and',
      'this card is the only channel that reports it. Nothing is blocked by it.',
    ],
  }),
  nightly: Object.freeze({
    every: 'every night',
    previous: 'the night before',
    about: (name) => [
      `\`${name}\` runs on \`main\` once a night, and no pull request, merge-queue build or other`,
      'scheduled run takes its measurement -- so this nightly run is the only thing that reports it, and',
      'this card is the only channel that carries it. Nothing is blocked by it.',
    ],
  }),
});

// ONE CARD PER WORKFLOW, not one card for both, and that is a decision rather
// than an oversight. `CI` and `Lint & Type Check` are two different batteries
// that go red for unrelated reasons; a single identity would make whichever
// filer ran second overwrite the other's diagnosis with its own, and the body
// is REWRITTEN on a refresh (a comment per run is the thing this shape avoids).
// The card's identity is therefore the workflow's name, and "a red run files
// one card, never two" holds per run, which is the unit that is red.
export function cardIdentity(workflowName) {
  const name = String(workflowName ?? '').trim();
  if (name === '') throw new Error('cardIdentity: the workflow name is required -- it IS the identity');
  const slug = name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
  if (slug === '') throw new Error(`cardIdentity: '${name}' slugs to nothing, so it cannot be an identity`);
  if (!Object.hasOwn(CARD_CADENCES, name)) {
    throw new Error(
      `cardIdentity: '${name}' has no cadence in CARD_CADENCES (${Object.keys(CARD_CADENCES).join(', ')}). ` +
        'Add it there in the same change that makes scheduled-full-run-card.yml watch it -- a defaulted ' +
        'cadence would print the wrong one on the only card that reports this run.'
    );
  }
  const cadence = CARD_CADENCES[name];
  return {
    workflowName: name,
    cadence,
    title: `${titlePrefix(cadence)} (${name})`,
    marker: `${markerPrefix(cadence)}-${slug}`,
    // Read by `matchesCard` only; a card is never FILED under a legacy identity.
    legacy: (CADENCE_PREDECESSORS[cadence] ?? []).map((old) =>
      Object.freeze({ title: `${titlePrefix(old)} (${name})`, marker: `${markerPrefix(old)}-${slug}` })
    ),
    labels: ['bug', 'domain:devx', 'priority:p0'],
  };
}

// Is this issue THIS card? Two ways in, because either can be edited away: the
// title prefix, and the body marker -- each in the current cadence's spelling
// or in a predecessor's (`identity.legacy`). A PULL REQUEST is never this card --
// `listForRepo` returns PRs too, and a PR titled after this card would
// otherwise swallow the file and the real red would never be reported.
export function matchesCard(issue, identity) {
  if (!issue || issue.pull_request) return false;
  const title = String(issue.title ?? '');
  const body = String(issue.body ?? '');
  return [identity, ...(identity.legacy ?? [])].some(
    (spelling) => title.startsWith(spelling.title) || body.includes(spelling.marker)
  );
}

// The de-dup decision, over a PAGED listing of OPEN issues.
//
// `listPage(n)` returns that page's issues; a page shorter than `perPage` ends
// the listing. A listing that hits `maxPages` without ending has NOT
// established absence, and filing on an unestablished absence is exactly how a
// filer mints a duplicate every hour -- so it throws rather than creating.
export async function findExistingCard({ identity, listPage, perPage = 100, maxPages = 10 }) {
  const found = [];
  let complete = false;
  for (let page = 1; page <= maxPages; page += 1) {
    const batch = (await listPage(page)) ?? [];
    for (const issue of batch) if (matchesCard(issue, identity)) found.push(issue);
    if (batch.length < perPage) {
      complete = true;
      break;
    }
  }
  if (!complete) {
    throw new Error(
      `the open-issue scan hit its ${maxPages}-page bound without completing -- absence is NOT ` +
        'established, so nothing was filed. The verdict is in this run summary.'
    );
  }
  // The OLDEST open card wins: that is the one any duplicates were closed
  // against, and the one whose grading the devx seat already did.
  return found.sort((a, b) => a.number - b.number)[0] ?? null;
}

// The callbacks `fileOrRefreshCard` is wired with. Checked on EVERY call, both
// paths: a workflow that drops one fails on its next red, whichever path that
// red takes, instead of only on the rare refresh of a `pm:blocked` card.
const CARD_CALLBACKS = Object.freeze([
  'listPage',
  'createIssue',
  'updateIssue',
  'listComments',
  'getIssue',
  'addLabels',
  'removeLabel',
]);

// The whole decision, so that "one red run files one card, the next refreshes
// it" is a property something can DRIVE rather than a sentence in a workflow
// comment. The caller supplies thin callbacks over the API and nothing else;
// every branch of the judgement is here.
//
// ⛔ `create` is reached ONLY through `findExistingCard`, which throws on a
// scan it could not complete. An exception here therefore files nothing, which
// is the correct direction: a missed refresh costs one stale body, and a
// spurious create costs a duplicate card every hour until somebody notices.
//
// `body` is the text, or a function of the open card (`null` when there is none)
// for a card that keeps something of its last body (`./main-push-red.mjs`).
export async function fileOrRefreshCard({
  identity,
  body,
  listPage,
  createIssue,
  updateIssue,
  listComments,
  getIssue,
  addLabels,
  removeLabel,
  ownerRepo,
  perPage,
  maxPages,
}) {
  const wired = { listPage, createIssue, updateIssue, listComments, getIssue, addLabels, removeLabel };
  const missing = CARD_CALLBACKS.filter((name) => typeof wired[name] !== 'function');
  if (missing.length > 0) {
    throw new Error(`fileOrRefreshCard: not wired with ${missing.join(', ')} -- nothing was read or written`);
  }
  if (!/^[^/\s]+\/[^/\s]+$/.test(String(ownerRepo ?? ''))) {
    throw new Error(
      `fileOrRefreshCard: ownerRepo '${ownerRepo}' is not owner/name -- a bare \`#N\` blocker is resolved against it`
    );
  }
  const existing = await findExistingCard({ identity, listPage, perPage, maxPages });
  if (existing) {
    // Rewritten in place, never a comment per run. ⛔ No GRADE is ever written
    // here (priority, lane, type): grading is the devx seat's and a refresh
    // must not undo it. The one label a refresh may move is a STATE, and only
    // the stale-block swap below moves it.
    const block = await judgeCardBlock({ issue: existing, ownerRepo, listComments, getIssue });
    if (block.verdict === 'expired') {
      // Labels FIRST, the body after, so the body never says "moved" about a
      // move that did not happen. Additive POST, then ONE remove by name --
      // ⛔ never a whole-set write (`check:whole-set-label-write`). The add
      // goes first, as `scripts/pm/label-write.mjs` orders it: a remove that
      // then fails leaves two state labels (the patrol's ONE-OF rows name
      // that), never a card with none. A failed write THROWS before the body
      // is touched -- the card stays exactly as the previous run left it and
      // the run summary reports it NOT WRITTEN, the same posture as a scan
      // that could not complete.
      await addLabels({ number: existing.number, labels: [QUEUE_LABEL] });
      try {
        await removeLabel({ number: existing.number, name: BLOCKED_LABEL });
      } catch (error) {
        // Already gone (a seat moved it between the listing and this write):
        // the state this write wanted is the state the card is in.
        if (error?.status !== 404) throw error;
      }
    }
    const note = renderBlockNote(block);
    const text = typeof body === 'function' ? body(existing) : body;
    await updateIssue({ number: existing.number, body: note ? withBlockNote(text, note, identity.footer) : text });
    return { action: 'refreshed', number: existing.number, block: block.verdict, blockSummary: summariseBlock(block) };
  }
  const created = await createIssue({ title: identity.title, body: typeof body === 'function' ? body(null) : body, labels: identity.labels });
  return { action: 'filed', number: created.number };
}

// ---------------------------------------------------------------------------
// A STALE `pm:blocked` on the card a refresh rewrites
// ---------------------------------------------------------------------------
//
// THE DEFECT, measured on #23885 (2026-10-16 .. 10-18). The triage seat graded
// the CI card `pm:blocked` on #23908 and parked the `Blocked-by:` line in a
// COMMENT, because this filer rewrites the body. #23908 closed the same day.
// Two days later the hourly run went red on a NEW failure; the refresh rewrote
// the body and, labels being create-only, left `pm:blocked` -- the label that
// tells every seat "not yours". The red sat in nobody's queue until the next
// triage round re-queued it by hand.
//
// THE RULE. On a refresh of a card carrying `pm:blocked`, every `Blocked-by:`
// target the card names -- body AND comments, line-initial, read by the
// patrol's own reader -- is resolved. When EVERY one is a LOCAL card that has
// closed (a PR: merged), no `Unlock-action:` line names another unlock, and the
// card has no assignee, the refresh swaps `pm:blocked` for `pm:queue` and says
// so in the refreshed body. Anything else changes no label:
//
//   not pm:blocked        nothing read at all
//   no target named       H4's row (a block with no line), not this refresh's
//   any target OPEN       the block still holds: the hourly reds are expected
//   any target UNREAD     unread is not closed (#4690) -- never released on it
//   a CROSS-REPO target   closed upstream means merged THERE, not consumable
//     that is CLOSED      HERE: 「跨仓解锁判据是消费方可安装,⛔ 不是上游已合并」
//                         (pm-dispatch SKILL.md, the state model), and a fix
//                         not yet installable goes to `pm:on-hold` with a
//                         consumer-side `Restart-when:`, 「⛔ 不回 `pm:queue`」.
//                         objectstack consumes objectui through the
//                         `.objectui-sha` pin, so the next hourly red is the
//                         SAME failure until the pin moves -- never released
//   a PR target CLOSED    abandoned, not landed (#27846): the issues API answers
//     UNMERGED            a PR number `closed` whether or not it merged, and
//                         only `pull_request.merged_at` tells the two apart --
//                         never released
//   an `Unlock-action:`   the card names an unlock other than closure
//     line (any channel)  (`references/state-machine.md`, `pm:blocked`), so
//                         closure is not its exit -- never released. Any value
//                         withholds, a spelling the patrol does not recognise
//                         included: stricter than the patrol's silent fallback,
//                         in the one direction that cannot release a card
//   comments unread       an OPEN blocker could be in them -- never released
//   assigned              the move to `pm:queue` is the holder's release act
//                         (clear the assignee + `Release:` line, one write);
//                         `pm:queue` with an assignee is the patrol's H24
//
// WHY THIS IS NOT A REFLEXIVE RELEASE. The state model forbids releasing a
// block just because its upstream closed (「上游已关 ⇒ 先重新推导是否有新阻塞并
// 改写该行,⛔ 不反射式放行」). The trigger here is not the upstream closing --
// that happened, here, two days earlier and moved nothing. It is a NEW red,
// which is the re-derivation: an undiagnosed failure that arrived after every
// named blocker closed is new work, and it can have no recorded blocker yet
// (a seat that knew one would have named it, and an OPEN target holds the
// card). That is the condition the triage seat itself wrote on #23885 when it
// parked the card: "If the next hourly run names a second failing job, that
// job is new work, and this label comes off." It holds only for a LOCAL
// target, whose closure means its fix landed on this `main`; a closed
// cross-repo target says nothing about this tree, which is why it holds the
// card (the table above).
//
// WHY THE UNION OF BOTH CHANNELS. The patrol's H19 FOUNDS an expiry on the
// body's set whenever the body states one, because a body is the canonical
// home. This card's body is generated, so for it the comment thread is the
// only place a line survives; and requiring EVERY target in EITHER channel to
// be closed is strictly the more withholding rule: whenever this swaps, H19
// reads the same card as a full discharge (the self-test pins that).
//
// ⛔ Never a grade (priority, lane, type) and never any other label. ⛔ Never
// the assignee. ⛔ No comment: the record is the refreshed body, the label
// events on the timeline, and this run's log.

export const BLOCKED_LABEL = 'pm:blocked';
export const QUEUE_LABEL = 'pm:queue';

// The pure verdict over resolved targets. `resolutions` are
// `blockerTargetsFor`'s targets, each carrying `local` and `state`
// ('open' | 'closed' | 'unresolved') -- the shape H19 judges -- and, on a PR
// that closed without merging, `unmerged: true`.
// `unlockActions` are the card's `Unlock-action:` values, both channels.
export function staleBlockVerdict({ issue, resolutions, unlockActions = [] }) {
  if (!labelNames(issue ?? {}).includes(BLOCKED_LABEL)) return { verdict: 'not-blocked' };
  const rows = resolutions ?? [];
  if (rows.length === 0) return { verdict: 'no-target' };
  const open = rows.filter((r) => r.state === 'open');
  const unread = rows.filter((r) => r.state !== 'open' && r.state !== 'closed');
  // A PR closed unmerged never landed its fix anywhere: it withholds.
  const unmerged = rows.filter((r) => r.state === 'closed' && r.unmerged === true);
  // Closed THERE is not consumable HERE: a closed cross-repo target withholds.
  const upstream = rows.filter((r) => r.state === 'closed' && r.local !== true);
  const declared = [...(unlockActions ?? [])];
  if (open.length > 0 || unread.length > 0 || unmerged.length > 0 || upstream.length > 0 || declared.length > 0) {
    return { verdict: 'held', open, unread, unmerged, upstream, unlockActions: declared };
  }
  const assignees = (issue?.assignees ?? []).map((a) => String(a?.login ?? a));
  if (assignees.length > 0) return { verdict: 'assigned', assignees };
  return { verdict: 'expired' };
}

// Every comment on the card, bounded like the open-issue scan and for the same
// reason: a read that stops at its bound has not established that no OPEN
// `Blocked-by:` line sits on a page it never read, so it THROWS rather than
// hand a partial thread to a judgement that could release on it.
async function readCardComments({ number, listComments, perPage, maxPages }) {
  const bodies = [];
  for (let page = 1; page <= maxPages; page += 1) {
    const batch = (await listComments({ number, page, perPage })) ?? [];
    for (const comment of batch) bodies.push(typeof comment === 'string' ? comment : String(comment?.body ?? ''));
    if (batch.length < perPage) return bodies;
  }
  throw new Error(`the comment read hit its ${maxPages}-page bound without completing`);
}

// Read what the verdict needs -- nothing at all for a card that is not
// `pm:blocked` -- and judge it. A read that fails is a verdict (`unjudged`, or
// an `unresolved` target), never an exception: the body refresh is this
// filer's product and a label it cannot judge must not cost it.
export async function judgeCardBlock({ issue, ownerRepo, listComments, getIssue, perPage = 100, maxPages = 10 }) {
  if (!labelNames(issue ?? {}).includes(BLOCKED_LABEL)) return { verdict: 'not-blocked', resolutions: [] };
  let comments;
  try {
    comments = await readCardComments({ number: issue.number, listComments, perPage, maxPages });
  } catch (error) {
    return { verdict: 'unjudged', detail: `the card's comments could not be read (${error.message})`, resolutions: [] };
  }
  const resolutions = [];
  for (const target of blockerTargetsFor(issue, comments, ownerRepo)) {
    try {
      const got = await getIssue({ repo: target.repo, number: target.number });
      const state = got?.state === 'closed' || got?.state === 'open' ? got.state : 'unresolved';
      // A PR answers in the issues API's PR shape; a closed one with no
      // `merged_at` was abandoned (a missing `merged_at` reads the same: held).
      const unmerged = state === 'closed' && got?.pull_request != null && !got.pull_request.merged_at;
      // A closed PR with a `merged_at` released by its MERGE: the note names it so.
      const merged = state === 'closed' && Boolean(got?.pull_request?.merged_at);
      resolutions.push({
        ...target,
        state,
        closedAt: got?.closed_at ?? null,
        ...(unmerged ? { unmerged: true } : {}),
        ...(merged ? { merged: true } : {}),
        detail: state === 'unresolved' ? `answered state '${got?.state}'` : null,
      });
    } catch (error) {
      resolutions.push({ ...target, state: 'unresolved', closedAt: null, detail: String(error?.message ?? error) });
    }
  }
  const unlockActions = [issue?.body, ...comments].flatMap((text) => directiveValues(text, 'Unlock-action'));
  return { ...staleBlockVerdict({ issue, resolutions, unlockActions }), resolutions };
}

const targetName = (r) => (r.local ? `#${r.number}` : r.key);

// What each target reads as on the summary row. A closed cross-repo target, and
// a PR closed unmerged, are NAMED as the reason they hold, never a bare `closed`.
const targetReading = (r) => {
  if (r.state === 'closed' && r.unmerged === true) return `${targetName(r)} closed unmerged (a PR that never landed)`;
  if (r.state === 'closed' && r.local !== true) {
    return `${targetName(r)} closed upstream (not an unlock criterion for this consumer)`;
  }
  if (r.state === 'closed' && r.merged === true) return `${targetName(r)} merged`;
  return `${targetName(r)} ${r.state}`;
};

// One line for the run log: the verdict and what it was read from.
function summariseBlock(block) {
  const rows = (block.resolutions ?? []).map(targetReading);
  const unlocks = (block.unlockActions ?? []).map((v) => `Unlock-action: ${v} (its unlock is not closure)`);
  return [block.verdict, block.detail, rows.length > 0 ? rows.join(', ') : null, ...unlocks]
    .filter(Boolean)
    .join(' -- ');
}

// What the refreshed body says about the block, or null when it says nothing.
// ⛔ No line here may START with a directive key: the note would then be read
// as a body-borne `Blocked-by:` line by the very reader it reports on (the
// self-test runs the reader over every note).
export function renderBlockNote(block) {
  // Only reachable at `expired` or `assigned`, where `staleBlockVerdict` has
  // excluded every unmerged row: a closed PR here MERGED, and is named so.
  const closed = (block.resolutions ?? [])
    .map((r) => {
      const word = r.merged === true ? 'merged' : 'closed';
      return `${targetName(r)}${r.closedAt ? ` (${word} ${r.closedAt})` : ` (${word})`}`;
    })
    .join(', ');
  if (block.verdict === 'expired') {
    return [
      `## State: \`${BLOCKED_LABEL}\` → \`${QUEUE_LABEL}\`, moved by this refresh`,
      `This card carried \`${BLOCKED_LABEL}\`, and every \`Blocked-by:\` target it names is closed (a PR: merged): ${closed}.`,
      'A red run that arrives after the last named blocker closed is new work, so this refresh moved the card',
      `back to \`${QUEUE_LABEL}\` (one additive label write, one remove by name). Priority, lane and every other`,
      "label are untouched: grading stays the seat's. If this red is still the failure the block was about,",
      're-block the card with a line-initial `Blocked-by:` in a COMMENT -- this body is rewritten on every red.',
    ];
  }
  if (block.verdict === 'assigned') {
    return [
      `## State: \`${BLOCKED_LABEL}\`, and every blocker it names is closed (a PR: merged)`,
      `Every \`Blocked-by:\` target this card names is closed or merged (${closed}), so this red is new work -- but the`,
      `card is assigned (${block.assignees.map((a) => `\`${a}\``).join(', ')}), and moving it to \`${QUEUE_LABEL}\` is`,
      "the holder's release act (clear the assignee and post the `Release:` line, in one write), never this",
      "refresh's. No label was changed.",
    ];
  }
  return null;
}

// The last line `renderBody` writes. The block note goes directly above it.
export const CARD_FOOTER =
  '_Filed by `.github/workflows/scheduled-full-run-card.yml`. Generated by [Claude Code](https://claude.ai/code)_';

// `footer` is the identity's own last line when it has one (the `next`
// snapshot card below); the full-run cards share CARD_FOOTER.
export function withBlockNote(body, noteLines, footer = CARD_FOOTER) {
  const lines = String(body).split('\n');
  const at = lines.lastIndexOf(footer ?? CARD_FOOTER);
  if (at === -1) return [...lines, ...noteLines].join('\n');
  return [...lines.slice(0, at), ...noteLines, ...lines.slice(at)].join('\n');
}

// The card body. The run link and the commit range are the whole product: a red
// scheduled run says "main broke somewhere since the last green one" -- the last
// 4 hours for a 4-hourly workflow, the last night for a nightly one -- and the
// commits between the previous GREEN scheduled run and this one are that span.
export function renderBody({
  identity,
  runUrl,
  headSha,
  conclusion,
  sweptAt,
  previousGreen = null,
  commits = [],
  compareUrl = null,
  commitsTruncated = false,
  // Why no range could be named, in the caller's words. The two reasons -- no
  // previous green scheduled run in the API window, and a compare call that
  // failed -- read identically in the body without it, and they point in
  // opposite directions.
  rangeNote = null,
  // The jobs of a CANCELLED run that reached their own `timeout-minutes`, as
  // `{ name, detail }`, `detail` being GitHub's own sentence. Empty for a red run.
  overLimit = [],
  // GitHub ended the run without starting a job of it.
  neverStarted = false,
  // How often the failed jobs were tried, as lines (`./main-push-red.mjs`).
  // Empty for a workflow whose first red files the card.
  tries = [],
}) {
  // The cadence's words. `cardIdentity` refuses a workflow with no cadence; an
  // identity built by hand without one is refused here for the same reason.
  const words = CADENCE_WORDS[identity?.cadence];
  if (!words) {
    throw new Error(`renderBody: the identity carries no known cadence ('${identity?.cadence}') -- build it with cardIdentity`);
  }
  const heading = `## What landed since the last green ${identity.cadence} run`;
  const range = previousGreen
    ? `\`${String(previousGreen.head_sha).slice(0, 10)}\` (run ${previousGreen.run_id}, the last green ` +
      `\`${identity.workflowName}\` schedule run) .. \`${String(headSha).slice(0, 10)}\``
    : null;

  const suspects = previousGreen
    ? commits.length > 0
      ? [
          heading,
          '',
          `Range: ${range}${compareUrl ? ` — [compare](${compareUrl})` : ''}`,
          commitsTruncated
            ? '\n_Truncated by the compare API; open the compare link for the full list._'
            : '',
          '',
          ...commits.map((c) => `- \`${String(c.sha).slice(0, 10)}\` ${String(c.title).split('\n')[0]}`),
          '',
        ]
      : [
          heading,
          '',
          `Range: ${range}`,
          '',
          `⚠️ Nothing landed in that range. The same tree was green ${words.previous} and is red now, so`,
          'this is a FLAKE, an infrastructure fault, or a suite that depends on wall-clock time or on',
          'something outside the repository. ⛔ Do not go looking for the commit that broke it.',
          '',
        ]
    : [
        heading,
        '',
        '⚠️ No commit range could be named for this red run.',
        rangeNote ?? '',
        'Read the run log directly. ⛔ Do not take the absence of a range as "nothing changed": it is the',
        'absence of a READING, which is a different fact and points at this filer rather than at `main`.',
        '',
      ];

  return [
    `${identity.marker} — machine-findable marker for this generated card. ⛔ Do not delete this line: ` +
      `it is how the ${identity.cadence} full run finds this card instead of filing a new one ${words.every}.`,
    '',
    `# ${identity.title}`,
    '',
    `_Swept ${sweptAt} · [run log](${runUrl}) · commit \`${headSha}\` · conclusion \`${conclusion}\`._`,
    '',
    ...words.about(identity.workflowName),
    '',
    ...(tries.length > 0 ? ['## How often it was tried', '', ...tries, ''] : []),
    ...(overLimit.length > 0
      ? [
          '## Jobs cut off by their own time limit',
          '',
          'The jobs below ran out of time, so what they check has no result:',
          '',
          ...overLimit.map((job) => `- \`${job.name}\`: ${job.detail}`),
          '',
        ]
      : []),
    ...(neverStarted
      ? [
          '## The run never started',
          '',
          `GitHub ended this run as \`${conclusion}\` before any job of it started, so nothing it checks has a result.`,
          "Read GitHub's own message on the run page first: a run is kept from starting by its workflow file or by",
          'a setting of the repository, or it was cancelled or replaced while it waited, not by a test.',
          '',
        ]
      : []),
    `⛔ The remedy is never to narrow, skip or delete the failing check to make the ${identity.cadence} run green.`,
    `Fix what it names and let the next ${identity.cadence} run refresh this card; a card nobody reopens is closed by`,
    'the next green run being uneventful, not by editing this one.',
    '',
    ...suspects,
    CARD_FOOTER,
  ]
    .filter((line) => line !== '')
    .join('\n');
}

// ---------------------------------------------------------------------------
// THE `next` SNAPSHOT CARD -- the lane's one reader of its failures
// (ADR-0125, amendment of 2026-11-06; ruling record 6677910954)
// ---------------------------------------------------------------------------
//
// release.yml's `next` snapshot lane is started once a day by a cron, and
// GitHub mails a scheduled run's failure to the cron's author alone -- the
// committer of the workflow file, never the maintainer -- so nothing in the
// lane may rely on that mail. The lane therefore reports the things a
// human must learn of through THIS card, filed and refreshed by release.yml's
// `snapshot-next-card` job through `fileOrRefreshCard` above -- the same
// identity rule, the same de-dup, the same body-rewritten-in-place refresh as
// the full-run cards, and no second filer:
//
//   refusal          the preflight failed for a reason that is NOT one of the
//                    seven expected ones (a NOT MEASURED read, a group that is
//                    not the publishable set, a dry run that fails, a step that
//                    died). An EXPECTED refusal -- the candidate already on
//                    `next`, an RC cycle, a member not yet on npm, no fully
//                    green commit on main, a stable prompt waiting or a stable
//                    publish running, another run's snapshot running, a
//                    candidate from before the newest stable release -- is a
//                    quiet skip on the schedule (green, nothing queued, a
//                    notice) and a loud red on a dispatch,
//                    and files NOTHING either way: the dispatcher sees their
//                    own red run, and the red full battery already has its own
//                    full-run card above;
//   publish-failure  the snapshot job failed AFTER the maintainer approved it,
//                    or in the automatic mode (ADR-0125, amendment of
//                    2026-12-28), a half-finished publish included;
//   publish-cancelled  the snapshot job was cancelled after its version step,
//                    by a person or by its own time limit (#46432). Part of
//                    the group may be on npm.
//
// ONE fixed-title card for every case, refreshed in place: the body says which
// case this refresh is, the reason, the run link and the candidate commit. A
// success files nothing; a quiet skip files nothing. ⛔ The card never asks for
// a republish into a half-published snapshot and never a touch of `latest`:
// the fix for a partial publish is a fresh, complete snapshot with a new
// number (the body says so, every time).

export const SNAPSHOT_CARD_FOOTER =
  '_Filed by `.github/workflows/release.yml` (`snapshot-next-card`). Generated by [Claude Code](https://claude.ai/code)_';

/** The card's identity: fixed title, plain-text marker (never an HTML comment), create-only labels. */
export function snapshotCardIdentity() {
  return Object.freeze({
    title: 'next snapshot lane: unexpected refusal or publish failure',
    marker: 'os-next-snapshot-lane-card',
    legacy: Object.freeze([]),
    // Create-only, as `cardIdentity`'s: grading is the devx seat's after that.
    labels: Object.freeze(['bug', 'domain:devx', 'priority:p1']),
    footer: SNAPSHOT_CARD_FOOTER,
  });
}

/** The seven expected refusals, as the preflight job's `refusal` output spells them. */
export const SNAPSHOT_EXPECTED_REFUSALS = Object.freeze(['same-commit', 'rc-cycle', 'debut', 'no-green-commit', 'stable-lane', 'snapshot-running', 'behind-stable']);

/**
 * Which case this run is, from the two jobs' results and the preflight's
 * `refusal` output -- pure. `null` is "file nothing": a success, a quiet skip
 * (the preflight green with an expected refusal recorded), an expected
 * refusal refused loudly on a dispatch, a snapshot nobody approved (skipped, or
 * cancelled before its version step), an automatic re-run the guard step
 * withheld (`snapshotRefusal`: it published nothing, and a rewrite would wipe
 * the version the first attempt may have left half on npm), or a preflight that
 * never ran. A job cancelled AFTER its version step (`version` set) is a case:
 * GitHub ends a job at its `timeout-minutes` as `cancelled` too, and a publish
 * may have begun.
 */
export function snapshotCardCase({ preflightResult, preflightRefusal = '', snapshotResult, snapshotRefusal = '', version = '' }) {
  if (snapshotResult === 'failure') return String(snapshotRefusal ?? '') === '' ? 'publish-failure' : null;
  if (snapshotResult === 'cancelled' && String(version ?? '').trim() !== '') return 'publish-cancelled';
  if (preflightResult === 'failure' && String(preflightRefusal ?? '') === '') return 'refusal';
  return null;
}

/** The card body for one case. `commit` may be empty when the preflight died before selecting one. */
export function renderSnapshotCardBody({ identity, kind, reason, runUrl, commit, event, sweptAt, version = '', publishMode = '' }) {
  if (!['refusal', 'publish-failure', 'publish-cancelled'].includes(kind)) {
    throw new Error(`renderSnapshotCardBody: kind '${kind}' is not a case this card files (refusal, publish-failure, publish-cancelled)`);
  }
  const started = event === 'schedule' ? 'the daily schedule' : event === 'workflow_dispatch' ? 'a dispatch' : `the \`${event}\` event`;
  const automatic = publishMode === 'automatic';
  const cancelled = kind === 'publish-cancelled';
  const candidate = commit ? `\`${commit}\`` : 'none selected (the run died before the preflight named one)';
  const why =
    String(reason ?? '').trim() ||
    (kind === 'refusal' ? 'no reason was recorded by the run; read the run log, the preflight section first' : cancelled
        ? 'the snapshot job was cancelled: a person stopped it, or it met its own time limit; the run log says which'
        : `the snapshot job failed ${automatic ? 'in the automatic mode' : 'after the approval'}; the failing step is in the run log`);
  const ended = cancelled ? 'was cancelled' : 'failed';
  // The snapshot job's version output: set once the version step ran, so a
  // publish may have started; empty when the job failed before it.
  const reached = String(version ?? '').trim();
  const onNpm = reached
    ? `- Snapshot version: \`${reached}\` -- the version step ran, so part of the group MAY be on npm under \`next\` at it. Read npm's answers in the run log before anything else.`
    : '- The version step did not run: nothing reached npm. The failure is before the publish (the second preflight, the build or the guard); read the run log.';
  const what =
    kind === 'refusal'
      ? [
          '## An UNEXPECTED preflight refusal',
          '',
          'The preflight refused for a reason that is none of the seven expected ones (the candidate already on `next`,',
          'an RC cycle, a fixed-group member not yet on npm, no fully green commit on `main`, a stable prompt waiting or',
          "a stable publish running, another run's snapshot running, or a candidate from before the newest stable release --",
          'each of those is a quiet skip on the schedule and files nothing). Nothing was queued at the `release`',
          'environment and this run published nothing.',
          '',
          `- Reason: ${why}`,
          '',
          '⛔ The remedy is never to loosen the preflight so the run goes green. Read the reason, fix what it names,',
          "and let the next day's run refresh this card.",
        ]
      : [
          cancelled ? '## The publish was CANCELLED part way' : automatic ? '## The automatic publish FAILED' : '## The publish FAILED after the approval',
          '',
          automatic
            ? `The daily run published through \`environment: npm-next\`, with no approval, and the publish job ${ended} -- possibly`
            : `The maintainer approved the snapshot at \`environment: release\` and the publish job then ${ended} -- possibly`,
          'with part of the fixed group already on npm under `next`.',
          '',
          `- Reason: ${why}`,
          onNpm,
          '',
          '⛔ A partial publish is fixed by a FRESH, COMPLETE snapshot with a new number -- the next scheduled',
          'proposal, or one dispatch with `snapshot_next` -- which the preflight re-reads from scratch. ⛔ Never',
          'republish into the half-published version, and ⛔ never touch `latest` (ADR-0125; AGENTS.md Prime Directive',
          '15: a snapshot with neither the scheduled run in the automatic mode nor an approval behind it is an incident for the',
          'maintainer, never repaired with a counter-publish).',
        ];
  return [
    `${identity.marker} — machine-findable marker for this generated card. ⛔ Do not delete this line: it is how the`,
    'daily `next` snapshot lane finds this card instead of filing a new one each time it fails.',
    '',
    `# ${identity.title}`,
    '',
    `_Swept ${sweptAt} · [run log](${runUrl}) · started by ${started} · candidate commit ${candidate} · case \`${kind}\`._`,
    '',
    'The `next` snapshot lane of `release.yml` (ADR-0125, amendments of 2026-11-05, 2026-11-06 and 2026-12-28) cuts a',
    "snapshot of `main` once a day and publishes it on the maintainer's approval, or by itself while",
    '`OS_RELEASE_NEXT_AUTOPUBLISH_ENABLED` is on. GitHub mails a scheduled',
    "run's failure to the cron's author, never to the maintainer, so this card is the lane's one reader of its",
    'failures: an unexpected preflight refusal, and a publish that failed or was cancelled part way. A success files',
    'nothing; an expected refusal is a quiet skip and files nothing. The body is rewritten in place on every',
    'refresh, so it always describes the newest failing run.',
    '',
    ...what,
    '',
    identity.footer,
  ]
    .filter((line) => line !== '')
    .join('\n');
}

// ---------------------------------------------------------------------------
// WHY A CANCELLED RUN WAS CANCELLED -- the one reader, for the card
// (`./scheduled-full-run-card.mjs`, `./main-push-red.mjs`) and for the release
// gate (HALF 3). It lives here because both of those import this file.
// ---------------------------------------------------------------------------

/** The most pages of 100 jobs one attempt is read to. `CI`'s full battery is about one. */
const JOB_PAGES = 10;

/** Every job of the attempt `run` names. */
export async function attemptJobs({ github, owner, repo, run }) {
  const jobs = [];
  for (let page = 1; ; page += 1) {
    if (page > JOB_PAGES) throw new Error(`run ${run.id} lists more than ${JOB_PAGES * 100} jobs -- refusing to judge a partial list`);
    const { data } = await github.rest.actions.listJobsForWorkflowRunAttempt({
      owner, repo, run_id: run.id, attempt_number: run.run_attempt, per_page: 100, page,
    });
    jobs.push(...data.jobs);
    if (data.jobs.length < 100) return jobs;
  }
}

/** What GitHub writes on a job when a person, or a token acting for one, cancels its run. */
const CANCELLED_BY_SOMEONE = 'The run was canceled by';

/**
 * What GitHub wrote on each cancelled job of a list: the jobs that reached
 * their own time limit, whether a person or a newer run is on record as the
 * cause, and what the jobs that name neither say.
 */
export async function cancelCauses({ github, owner, repo, jobs }) {
  const over = [];
  const unexplained = [];
  let chosen = false;
  for (const job of jobs.filter((j) => j.conclusion === 'cancelled')) {
    const { data } = await github.rest.checks.listAnnotations({ owner, repo, check_run_id: job.id, per_page: 100 });
    const cause = classifyCancelAnnotations(data);
    if (cause.kind === 'timeout') over.push({ id: job.id, name: job.name, detail: cause.detail });
    else if (cause.kind === 'superseded' || data.some((a) => String(a?.message ?? '').trim().startsWith(CANCELLED_BY_SOMEONE))) chosen = true;
    else unexplained.push(`${job.name}: ${cause.detail}`);
  }
  return { over, chosen, unexplained };
}

/** The refusal to judge a cancelled run whose jobs name no cause. */
export const unexplainedCancel = (run, unexplained) =>
  new Error(
    `${run.name} run ${run.id} was cancelled and no job says why: no job reached its own time limit, and none names a person or a newer run. `
      + `Nothing is decided on a guess -- read ${run.html_url}. `
      + (unexplained.length > 0 ? `What the cancelled jobs say: ${unexplained.join('; ')}` : 'The run lists no cancelled job.'),
  );

/**
 * Why a cancelled run was cancelled (#46113).
 *
 * GitHub concludes a run `cancelled` when a job of it reached its own
 * `timeout-minutes`, the same word it gives a run that a person or a newer run
 * stopped. What tells them apart is the annotation on each cancelled job's
 * check run (a job's id is its check run's id):
 * `The job has exceeded the maximum execution time of 40m0s` against
 * `Canceling since a higher priority waiting request for …` or
 * `The run was canceled by …`.
 *
 * It is read per RUN. One job over its limit is enough, whatever stopped the
 * others: what it checks has no result, and nobody chose that. One job that
 * names a person or a newer run answers for the rest, because GitHub can leave
 * the other jobs of that run without an annotation (`CI` run 52000774272: one of
 * 16). ⛔ With neither, this THROWS, as a read that fails does, and the step is
 * red: a job no runner picked up ends `cancelled` too, and calling that a
 * choice would hide it.
 *
 * `jobs` is that attempt's list where the caller has read it already.
 *
 * @returns {Promise<{ id: number, name: string, detail: string }[]>} the jobs over their
 *   own limit, in the run's job order; empty only when a person or a newer run
 *   is on record as the cause
 */
export async function jobsOverTheirLimit({ github, owner, repo, run, jobs = null }) {
  const { over, chosen, unexplained } = await cancelCauses({ github, owner, repo, jobs: jobs ?? (await attemptJobs({ github, owner, repo, run })) });
  if (over.length === 0 && !chosen) throw unexplainedCancel(run, unexplained);
  return over;
}

// ---------------------------------------------------------------------------
// HALF 3 -- the release reads the full battery (#22998)
// ---------------------------------------------------------------------------
//
// A PR or queue build carries the FAST SET since #22998 (ci.yml's THE TWO
// SPEEDS; a queue build adds the dogfood shards since #30461 and, since
// #43502, runs no Test UI);
// `dogfood-verify` runs only on `main`'s push, 4-hourly schedule and dispatch
// runs, and the two live-database jobs there and on a queue entry whose paths
// name them. "Tested before a release" is
// therefore a statement about those runs, and this half makes it a gate:
// release.yml's `full-battery` job, which `publish` needs, so a refusal here
// means no deployment is queued at the `release` environment at all.
//
// THE SELECTION RULE, per workflow (`CI`, `Lint & Type Check`), pinned
// below:
//
//   1. candidates are runs whose event is `schedule` or `push`, on `main`,
//      `completed`, whose head is the release commit or one of its first-parent
//      ancestors in the window read from git;
//   2. a `cancelled` run carries no verdict and is passed over -- push runs on
//      `main` cancel each other (62 of 100 `CI` push runs and 81 of 100
//      `Lint & Type Check` push runs in the 2026-10-12 recording), so counting
//      them would refuse nearly every release for a reason that says nothing
//      about the tree. One kind is an answer, on both events: a run that a job's
//      own time limit cut off. GitHub calls it `cancelled` as well, nobody chose
//      it, and what the job checks has no result, so it decides and is not green.
//      `jobsOverTheirLimit` tells the two apart, and the gate refuses while it
//      cannot say which one a run is. A push run without a job was replaced while
//      it waited (HALF 1), so no time limit cut it off;
//   3. the NEAREST commit with a candidate decides, and on that commit the
//      newest run (`run_started_at`, which a re-run moves) -- so an older
//      green never outvotes a newer red, and a re-run that went green after a
//      flake does count;
//   4. the release passes only when EVERY workflow's chosen run concluded
//      `success`; every other conclusion, and no candidate at all, refuses;
//   5. a run on its SECOND OR LATER try is a candidate whatever its state
//      (#47244), so it is never passed over in favour of an older one. When rules
//      1 to 3 choose one that is
//        - under way: the gate refuses and says which run it waits for;
//        - `cancelled`, by no time limit: its newest earlier attempt that was not
//          cancelled, or that a time limit cut off (rule 2), stands in its place,
//          red or green, at the time THAT attempt started, and rule 3 is asked
//          again; with none the gate refuses, for want of an answer.
//      `main-push-red.mjs` has the failed jobs of a red run run once more, and
//      neither the time that takes nor a cancel of it is a green. A FIRST try
//      under way or cancelled is passed over (rules 1 and 2).
//
// ⛔ It never waits and never reads a run AFTER the release commit: a run on a
// later `main` head tested a different tree. ⚠️ A `push` run's Test Core is
// affected-only (#16467), so a push run is a narrower verdict than a scheduled
// one; the ruled rule reads both events, and that narrowing is recorded on
// #22998 rather than decided here. A push run that BORROWED the queue's
// verdict (HALF 4, #31519) is read through the borrowed path in
// `releaseGateVerdict`.

// The workflows whose full-battery runs the release reads, by file (the API's
// stable key) and by the name a reader sees.
export const RELEASE_GATE_WORKFLOWS = Object.freeze([
  // `borrows`: a `push` run of this workflow may carry its verdict BORROWED
  // from the merge queue (HALF 4, #31519). Such a run is read through the
  // borrowed path in `releaseGateVerdict`; lint.yml has no probe.
  Object.freeze({ file: 'ci.yml', name: 'CI', borrows: true }),
  Object.freeze({ file: 'lint.yml', name: 'Lint & Type Check' }),
  // `Spec Shape Gate` (spec-shape-gate.yml) was the third row: objectui `main`
  // compiled hourly against the spec built from the commit. It retired with
  // the objectui import (objectstack#25697): the Console is a workspace under
  // `ui/`, so ci.yml's `Type Check UI` compiles it against the spec in the PR
  // that moves the shape, and CI's own runs carry that verdict here.
]);

// The events that carry the full battery on `main`, and the one conclusion that
// carries no verdict of its own (rule 2 names the one kind that does). Both
// closed on purpose: widening either is a decision about what "tested" means,
// never a spelling fix.
export const FULL_BATTERY_EVENTS = Object.freeze(['schedule', 'push']);
export const NO_VERDICT_CONCLUSIONS = Object.freeze(['cancelled']);

// The workflow file that wires this half, as a quoted repo-relative literal so
// the dispatch derivation schedules this family for a card touching it.
export const RELEASE_WORKFLOW = '.github/workflows/release.yml';
// The job id in it that runs `--release-gate`, and the job that must need it.
export const RELEASE_GATE_JOB = 'full-battery';
export const RELEASE_PUBLISH_JOB = 'publish';

// How many first-parent commits the window spans, and how many pages of 100
// runs, in every state, per event per workflow are read. Generous against the 4-hourly
// schedule (#25771). More than half of the push runs are replaced while they wait
// (HALF 1) and carry no verdict, but the run that starts next does, so the nearest
// verdict is normally a handful of commits back, and 300 schedule runs are 50 days
// of them. Neither number is a clock: the gate never
// asks how OLD the deciding run is, only that it is the nearest one at or
// before the release commit -- so the cadence moved no freshness window here.
export const RELEASE_GATE_WINDOW = 400;
export const RELEASE_GATE_PAGES = 3;

const startedAt = (run) => String(run?.run_started_at ?? run?.created_at ?? '');

// Rule 5. An unfinished run may still carry the conclusion of the try before it.
const laterTry = (run) => Number(run?.run_attempt) > 1;
const wasCancelled = (run) => run?.status === 'completed' && NO_VERDICT_CONCLUSIONS.includes(run?.conclusion);
// Rule 2. `overLimit` is `jobsOverTheirLimit`'s answer: the jobs that reached
// their own limit, and none when a person or a newer run is on record. Without
// it nobody has said yet why this run was cancelled.
const cutOff = (run) => wasCancelled(run) && (run.overLimit ?? []).length > 0;
const causeOwed = (run) => wasCancelled(run) && run.overLimit === undefined;
const hasVerdict = (run) => (run?.status === 'completed' && !wasCancelled(run)) || cutOff(run);

// Rule 1-3 and 5: the run that decides for one workflow, or null when none
// qualifies. A caller asks `hasVerdict` of it before it reads a conclusion.
export function selectFullBatteryRun({ history, runs, workflowFile }) {
  const position = new Map((history ?? []).map((sha, index) => [sha, index]));
  const candidates = (runs ?? []).filter(
    (run) =>
      FULL_BATTERY_EVENTS.includes(run?.event) &&
      run?.head_branch === 'main' &&
      (hasVerdict(run) || laterTry(run) || causeOwed(run)) &&
      position.has(run?.head_sha) &&
      (run?.path === undefined || String(run.path).endsWith(`/${workflowFile}`))
  );
  candidates.sort(
    (a, b) =>
      position.get(a.head_sha) - position.get(b.head_sha) ||
      startedAt(b).localeCompare(startedAt(a)) ||
      Number(b.id) - Number(a.id)
  );
  const run = candidates[0];
  return run ? { run, distance: position.get(run.head_sha) } : null;
}

// The key of a run's `earlier` record in the map that also holds its borrowed one.
const earlierKey = (id) => `${id}/earlier`;
// ...and of why a run was cancelled.
const cancelKey = (id) => `${id}/cancelled`;

/** Rule 2's words for the jobs that ran out of time. */
const cutOffWords = (jobs) =>
  jobs.length === 1
    ? `cut off: the job \`${jobs[0].name}\` reached its own time limit, so what it checks has no result`
    : `cut off: ${jobs.length} jobs reached their own time limit (the first is \`${jobs[0].name}\`), so what they check has no result`;

// Rule 5's words. `earlier` is `{ attempt, conclusion, startedAt }`, the newest
// attempt before this one that answered, with its `overLimit` when a time limit cut
// it off; `{ attempt: null }` when somebody cancelled them all; or `{ error }`. It is
// asked only where `run` has no verdict of its own.
function withoutVerdict(run, where, earlier) {
  const tried = earlier.error !== undefined
    ? `What the try before it ended with could not be read (${earlier.error})`
    : earlier.attempt === null
      ? 'Every attempt before it was cancelled, which is no answer'
      : `Attempt ${earlier.attempt} was ${earlier.conclusion === 'success' ? 'green' : earlier.overLimit ? 'cut off at a time limit' : `red (\`${earlier.conclusion}\`)`}`;
  const next = earlier.error === undefined
    ? 'Start that run again, and release again when it has ended'
    : 'Release again, and start that run again if the read fails a second time';
  return run.status === 'completed'
    ? `the deciding run was cancelled on its newest try -- ${where}. ${tried}. ${next}`
    : `the gate waits for ${where}. ${tried}, and its jobs are running again. Release again when it has ended`;
}

// Rule 4 and 5, over both workflows. `history[0]` is the release commit.
//
// Besides the prose `lines` and `refusals`, the verdict carries `chosen` -- one
// machine-readable row per workflow that has a deciding run (its run id, event,
// head, DISTANCE and conclusion) -- and `distanceZero`, true exactly when every
// workflow has a deciding run and each sits ON the release commit. A reader that
// needs the distance reads those two fields, never the prose: the prose is for
// a human and may be reworded.
//
// `requireDistanceZero` is the `next` snapshot lane's rule (ADR-0125, amendment
// of 2026-11-05: "green at that commit" holds literally). With it, a deciding
// run on an ANCESTOR of the release commit refuses too, naming its distance;
// without it the rule is the stable lane's, unchanged.
//
// A BORROWED PUSH VERDICT (#31519). A `push` run of a `borrows` workflow whose
// queue-verdict probe found every pushed commit covered runs only the main-only
// jobs, Test Core and Test UI, and borrows the rest from the queue (HALF 4). Its own `success` is then
// not the whole battery, so when such a run decides, the gate re-reads the
// queue run it borrowed from: the newest `merge_group` run of the workflow on
// the SAME sha must be completed, `success`, and built on that commit's first
// parent, which `history` already holds. `borrowRecords` carries what the live
// half read for each deciding push run, keyed by run id:
//
//   { record: 'full' }                       the run has no borrowed-verdict job
//                                            (a full push run): read as before;
//   { record: 'borrowed', queueRuns: [...] } the job ran: the queue run decides;
//   { error: '...' }                         the read failed: refused.
//
// `borrowRecords` carries rule 5's reading too, under `earlierKey`: what the
// newest attempt before a run's last one that answered ended with; and rule 2's,
// under `cancelKey`: `{ overLimit }` or `{ error }` for a cancelled run.
//
// A deciding run whose record has NO entry refuses too and is listed in `pending`,
// so the live half reads exactly those runs and asks again; nothing defaults a
// push run to `full`, or an unread earlier attempt to green. Only the head commit's queue run is re-read here. The
// earlier commits of a multi-commit push were judged by the probe when it ran,
// and its job is the record that they were: the gate reads that record, it
// does not re-walk the push.
export function releaseGateVerdict({ history, runsByWorkflow, workflows = RELEASE_GATE_WORKFLOWS, requireDistanceZero = false, borrowRecords }) {
  const releaseCommit = history?.[0] ?? '';
  if (!releaseCommit) {
    return {
      ok: false,
      lines: [],
      refusals: ['no first-parent history was read, so no run can be placed at or before the release commit'],
      chosen: [],
      distanceZero: false,
      pending: [],
    };
  }
  const recordOf = (id) => (borrowRecords instanceof Map ? borrowRecords.get(id) : borrowRecords?.[id]);
  const lines = [];
  const refusals = [];
  const chosenRows = [];
  const pending = [];
  for (const { file, name, borrows } of workflows) {
    // Rule 5: a run whose later try was cancelled stands as the attempt that
    // answered, placed by that attempt's own start, so a newer answer on the
    // same commit still decides.
    const runs = (runsByWorkflow?.[file] ?? []).map((listed) => {
      const overLimit = causeOwed(listed) ? recordOf(cancelKey(listed.id))?.overLimit : undefined;
      const run = overLimit === undefined ? listed : { ...listed, overLimit };
      if (causeOwed(run)) return run;
      const earlier = recordOf(earlierKey(run?.id));
      return laterTry(run) && run.status === 'completed' && !hasVerdict(run) && earlier?.attempt
        ? { ...run, run_attempt: earlier.attempt, conclusion: earlier.conclusion, run_started_at: earlier.startedAt, stoppedTry: run.run_attempt, overLimit: earlier.overLimit ?? [] }
        : run;
    });
    const chosen = selectFullBatteryRun({ history, runs, workflowFile: file });
    if (!chosen) {
      refusals.push(
        `${name}: no completed ${FULL_BATTERY_EVENTS.join(' or ')} run on main at or before ${releaseCommit.slice(0, 10)} ` +
          `in the ${history.length}-commit window (a run that somebody cancelled carries no verdict)`
      );
      continue;
    }
    const { run, distance } = chosen;
    const place = (r) => `run ${r.id} (${r.event}, attempt ${r.run_attempt ?? 1}) on ${String(r.head_sha).slice(0, 10)}, ${distance} first-parent commit(s) before the release commit`;
    const where = `${place(run)}${run.stoppedTry ? `; its attempt ${run.stoppedTry} was cancelled` : ''}`;
    if (causeOwed(run)) {
      // Distance zero asks for a green ON this commit. A cancelled run behind it, or
      // one on its first try that is alone there, gives none whatever the reason, so
      // the reason is not read: the snapshot lane walks past one replaced push after
      // another. A later try on the commit is read: a green try before it stands (rule 5).
      if (requireDistanceZero && (distance > 0 || !laterTry(run)) && !selectFullBatteryRun({ history: [releaseCommit], runs: runs.filter((r) => r.id !== run.id), workflowFile: file })) {
        refusals.push(`${name}: distance zero is required, and no run on the release commit has a verdict: the nearest one was cancelled -- ${where}`);
        continue;
      }
      const record = recordOf(cancelKey(run.id));
      if (record === undefined) pending.push({ key: cancelKey(run.id), file, run });
      refusals.push(
        `${name}: the deciding run was cancelled, and nothing on record says whether a time limit or a person ended it ` +
          `(${record?.error ?? 'not read yet'}) -- ${where}. An unread run is not a green one. Release again, and start that run again if it stays so`
      );
      continue;
    }
    if (!hasVerdict(run)) {
      const earlier = recordOf(earlierKey(run.id));
      if (earlier === undefined) pending.push({ key: earlierKey(run.id), file, runId: run.id, before: run.run_attempt, event: run.event });
      refusals.push(`${name}: ${withoutVerdict(run, where, earlier ?? { error: 'not read yet' })}`);
      continue;
    }
    let borrowedFrom = null;
    // A push run that was cut off refuses whatever it borrowed. So does one that is red or behind
    // the commit where distance zero is required, and the snapshot lane walks past one after
    // another: their record is not read.
    const refusedAnyway = cutOff(run) || (requireDistanceZero && (distance !== 0 || run.conclusion !== 'success'));
    if (borrows === true && run.event === 'push' && !refusedAnyway) {
      const record = recordOf(run.id);
      if (record === undefined) {
        pending.push({ file, runId: run.id, headSha: String(run.head_sha), attempt: run.stoppedTry ? run.run_attempt : null });
        refusals.push(`${name}: push run ${run.id}'s borrowed-verdict record was not read -- ${where}`);
      } else if (record?.error !== undefined || !['full', 'borrowed'].includes(record?.record)) {
        refusals.push(`${name}: push run ${run.id}'s borrowed-verdict record could not be read (${record?.error ?? 'no record'}) -- ${where}`);
      } else if (record.record === 'borrowed') {
        const queueRun = decidingQueueRun(record.queueRuns, run.head_sha, file);
        const why = queueRunVerdict(queueRun, { sha: String(run.head_sha), parent: history[distance + 1] });
        if (why) {
          refusals.push(`${name}: push run ${run.id} borrowed its verdict from the merge queue, and ${why} -- ${where}`);
        } else {
          borrowedFrom = queueRun.id;
        }
      }
    }
    chosenRows.push({
      file,
      name,
      runId: run.id,
      event: run.event,
      attempt: run.run_attempt ?? 1,
      headSha: String(run.head_sha),
      distance,
      conclusion: run.conclusion,
      borrowedFrom,
    });
    const borrowed = borrowedFrom === null ? '' : `, borrowed from queue run ${borrowedFrom}`;
    lines.push(`${name}: ${run.conclusion} -- ${where}${borrowed}`);
    if (run.conclusion !== 'success') {
      refusals.push(`${name}: the newest full-battery run at or before the release commit ${cutOff(run) ? `was ${cutOffWords(run.overLimit)}` : `concluded ${run.conclusion}`} -- ${where}`);
    }
    if (requireDistanceZero && distance !== 0) {
      refusals.push(`${name}: distance zero is required and the deciding run is not on the release commit -- ${where}`);
    }
  }
  const distanceZero = chosenRows.length === workflows.length && chosenRows.every((row) => row.distance === 0);
  return { ok: refusals.length === 0, lines, refusals, chosen: chosenRows, distanceZero, pending };
}

// The machine-readable record of one verdict: what `--release-gate --json`
// prints on stdout, and what the snapshot lane reads with `jq`. Built from the
// verdict's fields alone, so it can never say something the verdict did not.
export function releaseGateRecord(verdict, { releaseCommit, requireDistanceZero = false } = {}) {
  return {
    ok: verdict?.ok === true,
    releaseCommit: String(releaseCommit ?? ''),
    requireDistanceZero: requireDistanceZero === true,
    distanceZero: verdict?.distanceZero === true,
    workflows: (verdict?.chosen ?? []).map((row) => ({ ...row })),
    refusals: [...(verdict?.refusals ?? [])],
  };
}

// The `next` snapshot lane's commit (ADR-0125, amendment of 2026-11-05): the
// NEWEST first-parent commit, walking back from `history[0]`, at which every
// workflow's deciding run is ON that commit and concluded `success` -- the head
// commit of the newest green full-battery run, at distance zero. It is the same
// verdict as the release gate's, asked with `requireDistanceZero` at each
// offset, so the selection and the gate can never disagree about a commit.
// A newer commit whose battery is red or unread is passed over (it is not a
// green run); null when no commit in the window qualifies. So is a commit whose
// run is under way on a second try: the snapshot publishes the commit it names
// and nothing newer, so an older commit that is green itself is as good an answer
// while that run is out.
//
// An offset whose verdict lists `pending` records stops the
// walk and returns them (`{ pending, offset }`), so the live half reads them
// and asks again: passing over that commit would pick an older one for want of
// a read, never because its battery is red.
export function selectSnapshotCommit({ history, runsByWorkflow, workflows = RELEASE_GATE_WORKFLOWS, borrowRecords }) {
  const window = history ?? [];
  for (let offset = 0; offset < window.length; offset += 1) {
    const verdict = releaseGateVerdict({ history: window.slice(offset), runsByWorkflow, workflows, requireDistanceZero: true, borrowRecords });
    if (verdict.pending.length > 0) return { pending: verdict.pending, offset };
    if (verdict.ok && verdict.distanceZero) return { commit: window[offset], offset, verdict };
  }
  return null;
}

// The exit a verdict maps to: 0 pass, EXIT_FINDINGS refuse.
export function releaseGateExit(verdict) {
  return verdict?.ok === true ? 0 : EXIT_FINDINGS;
}

// The wiring the verdict depends on, read from release.yml as TEXT (this file
// takes no dependency beyond node): the gate job runs `--release-gate`, the
// publish job needs it, and publish's `if:` opens with `success()` -- under
// `!cancelled()` a failed gate would no longer stop the publish.
function jobBlocks(yamlText) {
  const lines = String(yamlText).split('\n');
  const start = lines.findIndex((line) => line === 'jobs:');
  const blocks = new Map();
  if (start === -1) return blocks;
  let current = null;
  for (const line of lines.slice(start + 1)) {
    if (/^\S/.test(line)) break;
    const m = /^ {2}([A-Za-z0-9_-]+):\s*$/.exec(line);
    if (m) {
      current = m[1];
      blocks.set(current, []);
      continue;
    }
    if (current) blocks.get(current).push(line);
  }
  return blocks;
}

export function releaseGateWiring(yamlText) {
  const findings = [];
  const blocks = jobBlocks(yamlText);
  if (blocks.size === 0) return [`${RELEASE_WORKFLOW} has no \`jobs:\` block this reader can see`];
  const gate = blocks.get(RELEASE_GATE_JOB);
  const code = (block) => block.filter((line) => !/^\s*#/.test(line));
  if (!gate) {
    findings.push(`${RELEASE_WORKFLOW} has no \`${RELEASE_GATE_JOB}\` job`);
  } else {
    if (!code(gate).some((line) => /node scripts\/ci\/scheduled-full-run\.mjs --release-gate\b/.test(line))) {
      findings.push(`${RELEASE_WORKFLOW} job \`${RELEASE_GATE_JOB}\` never runs \`scripts/ci/scheduled-full-run.mjs --release-gate\``);
    }
    if (code(gate).some((line) => /^\s*continue-on-error:\s*true\b/.test(line))) {
      findings.push(`${RELEASE_WORKFLOW} job \`${RELEASE_GATE_JOB}\` sets continue-on-error, so its refusal cannot conclude failure`);
    }
  }
  const publish = blocks.get(RELEASE_PUBLISH_JOB);
  if (!publish) {
    findings.push(`${RELEASE_WORKFLOW} has no \`${RELEASE_PUBLISH_JOB}\` job`);
    return findings;
  }
  const needsLine = code(publish).find((line) => /^ {4}needs:/.test(line)) ?? '';
  const needs = needsLine.replace(/^ {4}needs:\s*/, '').replace(/[[\]]/g, '').split(',').map((s) => s.trim()).filter(Boolean);
  if (!needs.includes(RELEASE_GATE_JOB)) {
    findings.push(`${RELEASE_WORKFLOW} job \`${RELEASE_PUBLISH_JOB}\` does not need \`${RELEASE_GATE_JOB}\` (needs: ${needs.join(', ') || 'none'})`);
  }
  const ifAt = code(publish).findIndex((line) => /^ {4}if:/.test(line));
  const ifText = ifAt === -1 ? '' : code(publish).slice(ifAt).join('\n');
  const firstTerm = ifText.replace(/^ {4}if:\s*(>-|\|)?\s*/, '').trim();
  if (!firstTerm.startsWith('success() &&')) {
    findings.push(`${RELEASE_WORKFLOW} job \`${RELEASE_PUBLISH_JOB}\`'s \`if:\` does not open with \`success() &&\`, so a refused \`${RELEASE_GATE_JOB}\` would not stop it`);
  }
  return findings;
}

// -- The live half: git for the window, the Actions API for the runs. --------

function git(args) {
  const res = spawnSync('git', args, { encoding: 'utf8' });
  if (res.status !== 0) throw new Error(`git ${args.join(' ')} failed: ${String(res.stderr || res.error || '').trim()}`);
  return res.stdout.trim();
}

export function readFirstParentHistory(releaseCommit, window = RELEASE_GATE_WINDOW) {
  if (!/^[0-9a-f]{40}$/.test(String(releaseCommit))) {
    throw new Error(`the release commit '${releaseCommit}' is not a 40-hex sha`);
  }
  if (git(['rev-parse', '--is-shallow-repository']) !== 'false') {
    throw new Error('shallow clone: a first-parent window read here would stop at the graft, so the checkout must keep fetch-depth: 0');
  }
  return git(['rev-list', '--first-parent', `--max-count=${window}`, releaseCommit]).split('\n').filter(Boolean);
}

const apiHeaders = (token) => ({ Authorization: `Bearer ${token}`, Accept: 'application/vnd.github+json', 'X-GitHub-Api-Version': '2022-11-28' });

// ONE READ OF THE LISTING, RETRIED ONLY WHEN THE FAILURE IS TRANSIENT (#24741).
// One HTTP 502 on `lint.yml`'s `schedule` listing used to refuse a publish as
// NOT MEASURED with no second attempt: release run 39230668843, whose every
// full-battery verdict was green, shipped only after a manual re-run and a
// second `release` approval. Each page is now read through the citation gate's
// policy (`BOARD_READ_RETRY` in `../check-issue-citations.mjs`, whose docblock
// is the measurement):
//
//   retried      an HTTP 5xx, or a named connection failure (ECONNRESET,
//                UND_ERR_SOCKET) -- 3 attempts per read, 500 / 1000 ms apart;
//   final        any 4xx, an OK body with no `workflow_runs` array, and every
//                other error, on the first attempt.
//
// `budget` is the RUN's: `readFullBattery` creates one and hands it to every
// workflow x event x page it reads, so a flapping API costs one release gate
// at most `BOARD_READ_RETRY.retriesPerRun` retries, never that many per read.
// The default here exists for a caller that reads one listing on its own.
//
// ⛔ Not a weaker gate. A read whose ladder or budget is spent is thrown as the
// failure it is, its text naming the last answer and the attempts made, and the
// release gate turns that into the same NOT MEASURED refusal and exit as before.
//
// `state` narrows the listing to one state. The release gate reads every state:
// rule 5 needs a run that is under way again, and one listing holds it whichever
// way it moves while the gate reads.
export async function readRuns({ repo, token, file, event, state = '', pages = RELEASE_GATE_PAGES, fetchImpl = fetch, budget = boardReadBudget() }) {
  const runs = [];
  for (let page = 1; page <= pages; page += 1) {
    const url =
      `https://api.github.com/repos/${repo}/actions/workflows/${file}/runs` +
      `?branch=main&event=${event}${state && `&status=${state}`}&per_page=100&page=${page}`;
    const read = await readBoard(fetchImpl, url, { headers: apiHeaders(token) }, budget);
    if (!read.ok) throw readFailure(`GET ${url}`, read, budget.policy);
    // An OK answer without the array is an answer about the endpoint, not a
    // blip: final, and never retried.
    const batch = Array.isArray(read.body?.workflow_runs) ? read.body.workflow_runs : null;
    if (!batch) throw new Error(`GET ${url} answered no workflow_runs array`);
    runs.push(...batch);
    if (batch.length < 100) break;
  }
  return runs;
}

// Every listing one release gate reads, under ONE retry budget for the run.
export async function readFullBattery({ repo, token, workflows = RELEASE_GATE_WORKFLOWS, fetchImpl = fetch, budget = boardReadBudget() }) {
  const runsByWorkflow = {};
  for (const { file } of workflows) {
    runsByWorkflow[file] = [];
    for (const event of FULL_BATTERY_EVENTS) runsByWorkflow[file].push(...(await readRuns({ repo, token, file, event, fetchImpl, budget })));
  }
  return runsByWorkflow;
}

// The gate, as lines to print and an exit code. Both reads are injectable --
// `readHistory` (git) and `fetchImpl` / `sleep` (the Actions API) -- so the
// self-test drives the whole read path offline, refusal text included.
export async function runReleaseGate({ releaseCommit, repo, token, readHistory = readFirstParentHistory, fetchImpl = fetch, sleep, requireDistanceZero = false } = {}) {
  const budget = boardReadBudget({ sleep });
  let history;
  let runsByWorkflow;
  let verdict;
  try {
    if (!repo || !token) throw new Error('GITHUB_REPOSITORY and GITHUB_TOKEN are both required');
    history = readHistory(releaseCommit);
    runsByWorkflow = await readFullBattery({ repo, token, fetchImpl, budget });
    ({ result: verdict } = await withBorrowRecords(
      (borrowRecords) => releaseGateVerdict({ history, runsByWorkflow, requireDistanceZero, borrowRecords }),
      (wanted) => readGateRecord({ repo, token, ...wanted, fetchImpl, budget })
    ));
  } catch (error) {
    return {
      exit: EXIT_PREREQUISITE_NOT_MET,
      lines: [`::error::release gate NOT MEASURED -- ${error.message}. Refusing: an unread full battery is not a green one.`],
      verdict: null,
    };
  }
  const lines = verdict.lines.map((line) => `scheduled-full-run --release-gate: ${line}`);
  if (verdict.ok) {
    const at = requireDistanceZero ? 'ON' : 'at or before';
    lines.push(`scheduled-full-run --release-gate: PASS -- the full battery ${at} ${String(releaseCommit).slice(0, 10)} is green in every workflow (${RELEASE_GATE_WORKFLOWS.map((w) => w.name).join(', ')}).`);
  } else {
    for (const refusal of verdict.refusals) lines.push(`::error::release refused -- ${refusal}`);
  }
  return { exit: releaseGateExit(verdict), lines, verdict };
}

// The snapshot lane's selection, on the same two reads as the gate (git for
// the window from `from`, the Actions API for the runs) and the same refusal
// shape: an unread battery is NOT MEASURED, never "no commit qualifies".
export async function runSnapshotCommit({ from, repo, token, readHistory = readFirstParentHistory, fetchImpl = fetch, sleep } = {}) {
  const budget = boardReadBudget({ sleep });
  let history;
  let runsByWorkflow;
  let selection;
  try {
    if (!repo || !token) throw new Error('GITHUB_REPOSITORY and GITHUB_TOKEN are both required');
    history = readHistory(from);
    runsByWorkflow = await readFullBattery({ repo, token, fetchImpl, budget });
    ({ result: selection } = await withBorrowRecords(
      (borrowRecords) => selectSnapshotCommit({ history, runsByWorkflow, borrowRecords }),
      (wanted) => readGateRecord({ repo, token, ...wanted, fetchImpl, budget })
    ));
  } catch (error) {
    return {
      exit: EXIT_PREREQUISITE_NOT_MET,
      lines: [`::error::snapshot commit NOT MEASURED -- ${error.message}. Refusing: an unread full battery names no green commit.`],
      selection: null,
      record: { ok: false, from: String(from ?? ''), commit: null, offset: null, workflows: [] },
    };
  }
  if (!selection) {
    return {
      exit: EXIT_FINDINGS,
      lines: [
        `::error::snapshot refused -- no commit in the ${history.length}-commit first-parent window from ${String(from).slice(0, 10)} ` +
          `has every full-battery workflow (${RELEASE_GATE_WORKFLOWS.map((w) => w.name).join(', ')}) green ON it (distance zero).`,
      ],
      selection: null,
      record: { ok: false, from: String(from), commit: null, offset: null, workflows: [] },
    };
  }
  const { commit, offset, verdict } = selection;
  return {
    exit: 0,
    lines: [
      ...verdict.lines.map((line) => `scheduled-full-run --snapshot-commit: ${line}`),
      `scheduled-full-run --snapshot-commit: ${commit} -- the newest commit with the full battery green on it, ${offset} first-parent commit(s) behind ${String(from).slice(0, 10)}.`,
    ],
    selection,
    record: { ok: true, from: String(from), commit, offset, workflows: verdict.chosen.map((row) => ({ ...row })) },
  };
}

// ---------------------------------------------------------------------------
// HALF 4 -- a push run borrows the queue's verdict (#31519)
// ---------------------------------------------------------------------------
//
// Every commit that reaches `main` through the merge queue was tested there
// first: its `merge_group` run of ci.yml ran on the SAME sha, so on the same
// tree and the same ci.yml. Measured over the 136 `CI` push runs of
// 2026-11-07T13:00Z to 2026-11-08T13:00Z, every one ran on a sha with a green
// queue run, and each commit's queue run was built on that commit's first
// parent (208 of 208 commits). Re-running that battery on the push bought one
// signal: a flaky shard reading red the second time.
//
// So a `push` run asks first (`--queue-verdict`, ci.yml's `queue-verdict` job)
// and runs only what the queue did not:
//
//   1. THE COMMITS. The compare of `before...after`, where `before` is the
//      push base HALF 5 resolves (the last commit a push run tested, which is
//      `github.event.before` only when that push had a run), walked by
//      first parent from `after` back to `before`. A zero `before`, a compare
//      that is not `ahead` (a force-push), a commit the walk cannot find, a
//      merge commit, or more than QUEUE_VERDICT_COMMIT_CAP commits: NOT
//      COVERED. The window's largest push carried 5.
//   2. EACH COMMIT'S QUEUE RUN. The newest `merge_group` run of ci.yml whose
//      head is the commit (`run_started_at`, then id, so a re-run decides),
//      in any state. It must be completed, `success`, and built on the
//      commit's first parent: the ref `gh-readonly-queue/main/pr-N-<base>`
//      names the base, and only that base makes the queue's affected set the
//      one this commit's own diff selects.
//   3. THE VERDICT. COVERED only when every commit has such a run. Anything
//      else -- a missing run, a red or running one, another base, a refused
//      or unparseable read, a crash -- is NOT COVERED, and the push runs its
//      whole battery as before. ⛔ There is no third answer: the probe fails
//      toward running, never toward skipping.
//
// A covered push still runs the main-only jobs (THE TWO SPEEDS in ci.yml),
// and its `borrowed-verdict` job (`Borrowed queue verdict`) is the run's
// record that it borrowed: the release gate (HALF 3) reads that job and
// re-reads the head commit's queue run.
//
// ⛔ TEST CORE AND TEST UI ARE NEVER BORROWED (#43502). The queue does not run
// the second, so a push that borrowed it would leave a merge nobody tested. It
// runs the first on the group's affected set, and whether a push may borrow that
// was left as it was by the ruling that put it back (comment 8211532472): no. A
// covered push runs both: their plan, shards and aggregate are in
// `MAIN_ONLY_JOBS`, and `borrowedVerdictWiring` reds when one of them reads the
// probe. It holds the other half too: the jobs in `QUEUE_SKIPPED_JOBS` name the
// queue (and a draft) in their `if:`, each, because a plan that skips alone
// leaves its matrix on the full roster; and the jobs in `QUEUE_TEST_CORE_JOBS`
// run there, each handing its selection the event and no cut. This replaced
// #31519 Q2 = B, which borrowed Test UI from a whole-suite queue run.

// The two ci.yml job ids and the record job's display name, which the release
// gate finds the record by (`borrowedVerdictWiring` pins all three).
export const QUEUE_VERDICT_JOB = 'queue-verdict';
export const BORROWED_VERDICT_JOB = 'borrowed-verdict';
export const BORROWED_VERDICT_JOB_NAME = 'Borrowed queue verdict';
// The most commits one push run may cover and still borrow. Five in the window
// measured for #31519, when every push had its own run. Since HALF 5 a run
// covers every push since the last one that ran: at 15 to 20 merges an hour and
// a run of about 40 minutes that is 10 to 15 commits, and 42 landed in the
// busiest hour of 2026-12-22. A larger range runs in full. Each commit costs
// one listing read, and the compare is read at 100 a page.
export const QUEUE_VERDICT_COMMIT_CAP = 50;
// The merge queue's ref for an entry, which carries the base it was built on.
export const QUEUE_REF = /^gh-readonly-queue\/main\/pr-\d+-([0-9a-f]{40})$/;
const SHA_RE = /^[0-9a-f]{40}$/;
const short = (sha) => String(sha ?? '').slice(0, 10);

// The base sha a queue run's ref names, or null.
export function queueRunBase(run) {
  const m = QUEUE_REF.exec(String(run?.head_branch ?? ''));
  return m ? m[1] : null;
}

// The `merge_group` run of `workflowFile` that decides for `sha`: the newest
// one, in any state, so a newer red attempt is never outvoted by an older green.
export function decidingQueueRun(runs, sha, workflowFile = 'ci.yml') {
  const candidates = (runs ?? []).filter(
    (run) =>
      run?.event === 'merge_group' &&
      run?.head_sha === sha &&
      (run?.path === undefined || String(run.path).endsWith(`/${workflowFile}`))
  );
  candidates.sort((a, b) => startedAt(b).localeCompare(startedAt(a)) || Number(b.id) - Number(a.id));
  return candidates[0] ?? null;
}

// Why `run` does not cover commit `sha` with first parent `parent`, or null
// when it does.
export function queueRunVerdict(run, { sha, parent }) {
  if (!run) return `no merge_group run of the workflow is on ${short(sha)}`;
  if (!SHA_RE.test(String(parent ?? ''))) return `the first parent of ${short(sha)} is not known here, so queue run ${run.id}'s base cannot be checked`;
  if (run.status !== 'completed') return `queue run ${run.id} on ${short(sha)} is ${run.status}, not completed`;
  if (run.conclusion !== 'success') return `queue run ${run.id} on ${short(sha)} concluded ${run.conclusion}`;
  const base = queueRunBase(run);
  if (base !== parent) {
    return `queue run ${run.id} on ${short(sha)} was built on ${base ? short(base) : `the unreadable ref '${run.head_branch}'`}, not on the commit's first parent ${short(parent)}`;
  }
  return null;
}

// Rule 1: the pushed commits, head first, from the compare API's answer.
// `{ commits: [{ sha, parent }], reason }`; `reason` is null when walkable.
export function pushedCommits({ before, after, compare, cap = QUEUE_VERDICT_COMMIT_CAP }) {
  const refuse = (reason) => ({ commits: [], reason });
  if (!SHA_RE.test(String(after ?? ''))) return refuse(`the pushed head '${after ?? ''}' is not a 40-hex sha`);
  if (!SHA_RE.test(String(before ?? '')) || /^0+$/.test(before)) {
    return refuse(`the push names no previous head (before '${before ?? ''}'), so its commits cannot be walked`);
  }
  if (before === after) return refuse('the push moved no commit');
  if (compare?.status !== 'ahead') return refuse(`the compare of before...after reads '${compare?.status}', not 'ahead'`);
  const count = Number(compare.ahead_by);
  if (!Number.isInteger(count) || count > cap) return refuse(`the push carries ${compare.ahead_by} commit(s), over the cap of ${cap}`);
  const bySha = new Map((compare.commits ?? []).map((c) => [c?.sha, c]));
  const commits = [];
  for (let at = after; at !== before; ) {
    if (commits.length >= cap) return refuse(`the first-parent walk from ${short(after)} passes ${cap} commits before it reaches ${short(before)}`);
    const commit = bySha.get(at);
    if (!commit) return refuse(`commit ${short(at)} is not in the compare of before...after, so the walk never reaches ${short(before)}`);
    const parents = Array.isArray(commit.parents) ? commit.parents : [];
    if (parents.length !== 1) return refuse(`commit ${short(at)} has ${parents.length} parents; only a single-parent commit is borrowed`);
    commits.push({ sha: at, parent: String(parents[0]?.sha ?? '') });
    at = commits.at(-1).parent;
  }
  return { commits, reason: null };
}

// Rules 2 and 3 over the walked commits. `queueRunsBySha` maps each sha to the
// `merge_group` listing read for it. `rows` is one `{ sha, parent, runId }`
// per commit judged so far.
export function queueVerdict({ commits, queueRunsBySha, workflowFile = 'ci.yml' }) {
  const rows = [];
  if (!Array.isArray(commits) || commits.length === 0) return { covered: false, reason: 'no pushed commit was walked', rows };
  for (const { sha, parent } of commits) {
    const run = decidingQueueRun(queueRunsBySha?.get(sha), sha, workflowFile);
    const why = queueRunVerdict(run, { sha, parent });
    if (why) return { covered: false, reason: why, rows };
    rows.push({ sha, parent, runId: run.id });
  }
  return { covered: true, reason: null, rows };
}

// The record a push run's jobs carry: `borrowed` when its record job ran.
export function borrowedRecordOf(jobs) {
  const job = (jobs ?? []).find((j) => j?.name === BORROWED_VERDICT_JOB_NAME);
  return job && job.conclusion !== 'skipped' ? 'borrowed' : 'full';
}

// The wiring the borrowed path depends on, read from ci.yml as TEXT: the probe
// runs on push only and runs this mode; the record job keeps its name (the
// gate finds it by name, so a rename would read every push as a full run) and
// runs only on a covered push; every read of `covered` compares with the
// literal 'true', so an empty output (a probe that died) means the full
// battery; no job in `MAIN_ONLY_JOBS` reads the probe or its record at all;
// every job in `QUEUE_SKIPPED_JOBS` opens its `if:` with the two terms that keep
// it out of the queue and off a draft pull request; and every job in
// `QUEUE_TEST_CORE_JOBS` stays off a draft only, and hands its selection step
// exactly `TEST_CORE_SELECTION_ENV`.
// Each opens with the two pr-event terms check-expected-skips derives a
// PR / queue skip from (it reads no push term and no needs output); the
// last term is the one that decides, so the behaviour is the push term's.
const PR_EVENT_TERMS = "github.event_name != 'pull_request' && github.event_name != 'merge_group'";
export const QUEUE_VERDICT_IF = `${PR_EVENT_TERMS} && github.event_name == 'push'`;
export const BORROWED_VERDICT_IF = `\${{ success() && ${PR_EVENT_TERMS} && needs.${QUEUE_VERDICT_JOB}.outputs.covered == 'true' }}`;
// The jobs a push never borrows: the main-only jobs, those the queue runs by path,
// and Test Core's and Test UI's plan, shards and aggregate (#43502). `Test UI`
// reports on the queue over a skip, which is no verdict on the suite; `Test Core`
// is here because no ruling lets a push borrow it.
export const MAIN_ONLY_JOBS = Object.freeze([
  'temporal-conformance-drivers',
  'temporal-conformance-packages',
  'temporal-conformance',
  'dogfood-live-databases',
  'dogfood-verify',
  'ui-published-artifacts',
  'test-plan',
  'test',
  'test-gate',
  'test-ui-plan',
  'test-ui',
  'test-ui-gate',
]);
// The two jobs #43502 takes out of the queue and #43281 off a draft pull
// request, and the prefix that does both.
export const QUEUE_SKIPPED_JOBS = Object.freeze(['test-ui-plan', 'test-ui']);
export const QUEUE_SKIPPED_IF_PREFIX = "${{ !cancelled() && github.event_name != 'merge_group' && !github.event.pull_request.draft && ";
// The two jobs that run Test Core in the queue as on a pull request (the ruling
// on #43502, comment 8211532472), the prefix that keeps them off a draft, and
// every `OS_SHARD_*` input of their selection step but the plan's digest. The list
// is closed: a line more is a cut nobody ruled, and two jobs with different lines
// decide two different sets.
export const QUEUE_TEST_CORE_JOBS = Object.freeze(['test-plan', 'test']);
export const DRAFT_SKIPPED_IF_PREFIX = '${{ !cancelled() && !github.event.pull_request.draft && ';
export const TEST_CORE_SELECTION_ENV = Object.freeze([
  'OS_SHARD_EVENT_NAME: ${{ github.event_name }}',
  'OS_SHARD_PR_BASE_REF: ${{ github.event.pull_request.base.ref }}',
  'OS_SHARD_PR_PINNED_BASE_SHA: ${{ github.event.pull_request.base.sha }}',
  'OS_SHARD_MERGE_GROUP_BASE_SHA: ${{ github.event.merge_group.base_sha }}',
  'OS_SHARD_PUSH_BEFORE_SHA: ${{ needs.filter.outputs.push_base }}',
  "OS_SHARD_NARROW: ${{ github.event_name == 'pull_request' && 'true' || '' }}",
]);
export function borrowedVerdictWiring(ciYamlText) {
  const findings = [];
  const where = '.github/workflows/ci.yml';
  const blocks = jobBlocks(ciYamlText);
  const code = (block) => (block ?? []).filter((line) => !/^\s*#/.test(line));
  const jobIf = (block) => (code(block).find((line) => /^ {4}if:/.test(line)) ?? '').replace(/^ {4}if:\s*/, '').trim();
  const probe = blocks.get(QUEUE_VERDICT_JOB);
  if (!probe) {
    findings.push(`${where} has no \`${QUEUE_VERDICT_JOB}\` job`);
  } else {
    if (jobIf(probe) !== QUEUE_VERDICT_IF) findings.push(`${where} job \`${QUEUE_VERDICT_JOB}\`'s if: is '${jobIf(probe)}', not '${QUEUE_VERDICT_IF}'`);
    if (!code(probe).some((line) => /node scripts\/ci\/scheduled-full-run\.mjs --queue-verdict\b/.test(line))) {
      findings.push(`${where} job \`${QUEUE_VERDICT_JOB}\` never runs \`scripts/ci/scheduled-full-run.mjs --queue-verdict\``);
    }
  }
  const record = blocks.get(BORROWED_VERDICT_JOB);
  if (!record) {
    findings.push(`${where} has no \`${BORROWED_VERDICT_JOB}\` job`);
  } else {
    if (!code(record).some((line) => line === `    name: ${BORROWED_VERDICT_JOB_NAME}`)) {
      findings.push(`${where} job \`${BORROWED_VERDICT_JOB}\` is not named '${BORROWED_VERDICT_JOB_NAME}', the name the release gate reads`);
    }
    if (jobIf(record) !== BORROWED_VERDICT_IF) findings.push(`${where} job \`${BORROWED_VERDICT_JOB}\`'s if: is '${jobIf(record)}', not '${BORROWED_VERDICT_IF}'`);
  }
  const lines = String(ciYamlText).split('\n').filter((line) => !/^\s*#/.test(line));
  for (const line of lines) {
    for (const m of line.matchAll(/needs\.queue-verdict\.outputs\.covered(\s*(==|!=)\s*'([^']*)')?/g)) {
      if (m[3] !== 'true') findings.push(`${where} reads the probe's \`covered\` other than against the literal 'true': ${line.trim()}`);
    }
  }
  for (const id of MAIN_ONLY_JOBS) {
    if (!blocks.has(id)) findings.push(`${where} has no main-only job \`${id}\``);
    else if (code(blocks.get(id)).some((line) => line.includes(QUEUE_VERDICT_JOB) || line.includes(BORROWED_VERDICT_JOB))) {
      findings.push(`${where} main-only job \`${id}\` reads the queue verdict; a push never borrows what it carries, so it must run it`);
    }
  }
  for (const id of QUEUE_SKIPPED_JOBS) {
    if (blocks.has(id) && !jobIf(blocks.get(id)).startsWith(QUEUE_SKIPPED_IF_PREFIX)) {
      findings.push(`${where} job \`${id}\`'s if: does not open with '${QUEUE_SKIPPED_IF_PREFIX.trim()}', so the merge queue or a draft runs it (a plan that skips alone leaves its matrix on every shard)`);
    }
  }
  for (const id of QUEUE_TEST_CORE_JOBS) {
    if (!blocks.has(id)) continue;
    const own = jobIf(blocks.get(id));
    if (!own.startsWith(DRAFT_SKIPPED_IF_PREFIX) || own.includes('merge_group')) {
      findings.push(`${where} job \`${id}\`'s if: is '${own}': it must open with '${DRAFT_SKIPPED_IF_PREFIX.trim()}' and not name merge_group, or a draft runs it, or the merge queue stops running Test Core`);
    }
    const handed = code(blocks.get(id)).map((line) => line.trim()).filter((line) => /^OS_SHARD_(?!PLAN_DIGEST:)\w+:/.test(line));
    if (handed.join('\n') !== TEST_CORE_SELECTION_ENV.join('\n')) {
      findings.push(`${where} job \`${id}\` hands its selection ${JSON.stringify(handed)}, not exactly TEST_CORE_SELECTION_ENV: the merge queue runs every package its group affects, with no cut, and the plan and the shards read the same lines`);
    }
  }
  return findings;
}

// -- The live half of the probe. ---------------------------------------------

async function readApi({ url, token, fetchImpl, budget, field }) {
  const read = await readBoard(fetchImpl, url, { headers: apiHeaders(token) }, budget);
  if (!read.ok) throw readFailure(`GET ${url}`, read, budget.policy);
  if (!Array.isArray(read.body?.[field])) throw new Error(`GET ${url} answered no ${field} array`);
  return read.body;
}

// The jobs of a run's latest attempt, or of the attempt named.
export async function readRunJobs({ repo, token, runId, attempt = null, fetchImpl = fetch, budget = boardReadBudget(), pages = 3 }) {
  const jobs = [];
  for (let page = 1; page <= pages; page += 1) {
    const url = `https://api.github.com/repos/${repo}/actions/runs/${runId}/${attempt === null ? 'jobs?filter=latest&' : `attempts/${attempt}/jobs?`}per_page=100&page=${page}`;
    const batch = (await readApi({ url, token, fetchImpl, budget, field: 'jobs' })).jobs;
    jobs.push(...batch);
    if (batch.length < 100) return jobs;
  }
  throw new Error(`run ${runId} lists more than ${pages * 100} jobs`);
}

export async function readQueueRuns({ repo, token, sha, file = 'ci.yml', fetchImpl = fetch, budget = boardReadBudget() }) {
  const url = `https://api.github.com/repos/${repo}/actions/workflows/${file}/runs?event=merge_group&head_sha=${sha}&per_page=20`;
  return (await readApi({ url, token, fetchImpl, budget, field: 'workflow_runs' })).workflow_runs;
}

// One deciding push run's record for the release gate, read on the attempt that
// decides (null: the latest). A failed read is a record too, `{ error }`, which the verdict refuses.
export async function readBorrowRecord({ repo, token, runId, attempt = null, headSha, file, fetchImpl = fetch, budget = boardReadBudget() }) {
  try {
    if (borrowedRecordOf(await readRunJobs({ repo, token, runId, attempt, fetchImpl, budget })) === 'full') return { record: 'full' };
    return { record: 'borrowed', queueRuns: await readQueueRuns({ repo, token, sha: headSha, file, fetchImpl, budget }) };
  } catch (error) {
    return { error: error.message };
  }
}

// The two reads `jobsOverTheirLimit` makes, in the shape the card's step hands it,
// under this gate's own retry policy.
function cancelReads({ token, fetchImpl, budget }) {
  const get = async (path, listOf) => {
    const url = `https://api.github.com/repos/${path}`;
    const read = await readBoard(fetchImpl, url, { headers: apiHeaders(token) }, budget);
    if (!read.ok) throw readFailure(`GET ${url}`, read, budget.policy);
    if (!Array.isArray(listOf(read.body))) throw new Error(`GET ${url} answered no list`);
    return { data: read.body };
  };
  return {
    rest: {
      actions: {
        listJobsForWorkflowRunAttempt: ({ owner, repo, run_id: id, attempt_number: attempt, per_page: size, page }) =>
          get(`${owner}/${repo}/actions/runs/${id}/attempts/${attempt}/jobs?per_page=${size}&page=${page}`, (body) => body?.jobs),
      },
      checks: {
        listAnnotations: ({ owner, repo, check_run_id: id, per_page: size }) =>
          get(`${owner}/${repo}/check-runs/${id}/annotations?per_page=${size}`, (body) => body),
      },
    },
  };
}

// A waiting push run that a newer push replaced ends `cancelled` with no job at all
// (every one of the 354 cancelled push runs in the gate's listing of 2027-01-01), and
// no job can have run out of time. On any other event that is a cancel nobody explains.
const overLimitOf = async ({ repo, run, ...api }) => {
  const [owner, name] = repo.split('/');
  const github = cancelReads(api);
  const jobs = await attemptJobs({ github, owner, repo: name, run });
  if (run.event === 'push' && jobs.length === 0) return [];
  return jobsOverTheirLimit({ github, owner, repo: name, run, jobs });
};

// Rule 2's record of one cancelled run. A failed read, and a run that
// nobody explains, is a record too, `{ error }`, which the verdict refuses.
export async function readCancelRecord({ repo, token, run, fetchImpl = fetch, budget = boardReadBudget() }) {
  try {
    return { overLimit: await overLimitOf({ repo, token, run, fetchImpl, budget }) };
  } catch (error) {
    return { error: error.message };
  }
}

// Rule 5's record: the newest attempt before `before` that answered. A cancelled
// one did when a time limit cut it off. `event` is the run's.
export async function readEarlierAnswer({ repo, token, runId, before, event, fetchImpl = fetch, budget = boardReadBudget() }) {
  try {
    for (let attempt = before - 1; attempt >= 1; attempt -= 1) {
      const url = `https://api.github.com/repos/${repo}/actions/runs/${runId}/attempts/${attempt}`;
      const read = await readBoard(fetchImpl, url, { headers: apiHeaders(token) }, budget);
      if (!read.ok) throw readFailure(`GET ${url}`, read, budget.policy);
      const conclusion = read.body?.conclusion;
      if (!conclusion) throw new Error(`GET ${url} answered no conclusion`);
      const stopped = NO_VERDICT_CONCLUSIONS.includes(conclusion);
      const overLimit = stopped ? await overLimitOf({ repo, token, run: { ...read.body, id: runId, run_attempt: attempt, event: event ?? read.body.event }, fetchImpl, budget }) : [];
      if (stopped && overLimit.length === 0) continue;
      const startedAt = read.body.run_started_at;
      if (!startedAt) throw new Error(`GET ${url} answered no start time`);
      return { attempt, conclusion, startedAt, ...(stopped && { overLimit }) };
    }
    return { attempt: null };
  } catch (error) {
    return { error: error.message };
  }
}

// The one record a `pending` row of the verdict asks for.
export const readGateRecord = (wanted) =>
  wanted.run !== undefined ? readCancelRecord(wanted) : wanted.before === undefined ? readBorrowRecord(wanted) : readEarlierAnswer(wanted);

// Asks `decide(records)` until its answer lists no `pending` record, reading
// each pending one once. Every round reads at least one new record, so it ends;
// the cap turns a runaway into NOT MEASURED rather than a slow gate. What fills it on
// an ordinary day depends on who asks. The release gate: a line of pushes that were
// replaced while they waited, one record each (rule 2). The snapshot lane, which walks
// from commit to commit and passes those over unread: a line of commits whose push run
// is green, one borrowed record each, while another workflow has no green run on them.
// The way out of both: the line shortens when the run in progress ends, or a run started
// again on the release commit itself (the snapshot lane: on its newest commit) decides
// without it.
export const BORROW_RECORD_READS = 50;
export async function withBorrowRecords(decide, readRecord, cap = BORROW_RECORD_READS) {
  const records = new Map();
  for (;;) {
    const result = decide(records);
    const pending = (result?.pending ?? []).filter((wanted) => !records.has(wanted.key ?? wanted.runId));
    if ((result?.pending ?? []).length === 0) return { result, records };
    if (pending.length === 0) throw new Error('a record was read and is still pending');
    for (const wanted of pending) {
      if (records.size >= cap) throw new Error(
        `more than ${cap} records would be read before an answer. At the release gate too many cancelled runs stand between the release commit and the nearest answer, ` +
          'most often pushes that were replaced while they waited; on the snapshot lane too many commits have a green push run and no green run of another workflow. ' +
          'Try again when the run in progress on main has ended, or start the run on the release commit (a snapshot: the newest commit) again'
      );
      records.set(wanted.key ?? wanted.runId, await readRecord(wanted));
    }
  }
}

// The probe, as one answer. It never throws and never exits non-zero on a
// decided outcome: every failure is `covered: false` with its reason.
export async function runQueueVerdict({ before, after, repo, token, fetchImpl = fetch, sleep } = {}) {
  const budget = boardReadBudget({ sleep });
  const notCovered = (reason, rows = []) => ({ covered: false, reason, rows, headRun: null });
  try {
    if (!repo || !token) throw new Error('GITHUB_REPOSITORY and GITHUB_TOKEN are both required');
    const early = pushedCommits({ before, after, compare: { status: 'ahead', ahead_by: 0, commits: [] } });
    if (early.reason && !early.reason.startsWith('commit ')) return notCovered(early.reason);
    const compareUrl = `https://api.github.com/repos/${repo}/compare/${before}...${after}?per_page=100`;
    const compare = await readApi({ url: compareUrl, token, fetchImpl, budget, field: 'commits' });
    const walk = pushedCommits({ before, after, compare });
    if (walk.reason) return notCovered(walk.reason);
    const queueRunsBySha = new Map();
    for (const { sha } of walk.commits) queueRunsBySha.set(sha, await readQueueRuns({ repo, token, sha, fetchImpl, budget }));
    const verdict = queueVerdict({ commits: walk.commits, queueRunsBySha });
    if (!verdict.covered) return notCovered(verdict.reason, verdict.rows);
    return { covered: true, reason: null, rows: verdict.rows, headRun: verdict.rows[0].runId };
  } catch (error) {
    return notCovered(`the queue's verdict could not be read (${error.message})`);
  }
}

// The probe's lines and its GITHUB_OUTPUT body.
export function renderQueueVerdict(result) {
  const lines = [];
  for (const row of result.rows) lines.push(`queue-verdict: ${short(row.sha)} (parent ${short(row.parent)}) -- queue run ${row.runId}, success`);
  if (result.covered) {
    lines.push(
      'queue-verdict: COVERED -- every pushed commit has a green queue run on its first parent; this push runs the main-only jobs, ' +
        'Test Core and Test UI, and borrows the rest.'
    );
  } else {
    lines.push(`queue-verdict: NOT COVERED -- ${result.reason}. This push runs its whole battery.`);
  }
  const output = [
    `covered=${result.covered ? 'true' : 'false'}`,
    `reason=${String(result.reason ?? '').replace(/\s+/g, ' ')}`,
    `runs=${result.rows.map((row) => row.runId).join(',')}`,
    `head_run=${result.headRun ?? ''}`,
  ];
  return { lines, output: `${output.join('\n')}\n` };
}

// ---------------------------------------------------------------------------
// HALF 5 -- the commit a push run diffs from (the order of 2026-12-23)
// ---------------------------------------------------------------------------
//
// Push runs on `main` share one concurrency group (HALF 1): one runs, the
// newest push waits, and a push that arrives while another is waiting replaces
// it. The replaced push's run ends `cancelled` without starting a job. So
// `github.event.before` no longer names where the last TESTED commit is: it
// names the previous push, which may be one nobody ran.
//
// THE RULE. A push run's diff base is the nearest first-parent ancestor of the
// pushed head that carries a `push` run of ci.yml, on `main`, `completed`, with
// a conclusion in PUSH_BASE_CONCLUSIONS. That run tested everything up to its
// own head, by this same rule, so the chain has no gap:
//
//   success, failure   a verdict: the run's jobs ran. A red one is read by
//                      `main-push-red.mjs`, as before;
//   cancelled          the replaced push, or a run somebody stopped: no base;
//   success or         no base when `Test Core` or `Test UI` has no answer of its
//   failure, untested  own. A run somebody stops by hand can end `failure` with
//                      its shards cancelled and no `Test Core` job at all (run
//                      51247813245, 2026-12-23): the cancelled shards'
//                      packages went untested. `Test Core` can also be green
//                      over cancelled shards: on a push the shard gate passes
//                      a matrix cancelled before any shard attested. So a
//                      cancelled shard of either suite is no answer, whatever
//                      its aggregate says. The jobs of the run the rule picks
//                      are read before it counts (`resolvePushBase`), and an
//                      untested one is passed over;
//   anything else,     no base either. The list is closed on purpose: a new
//     or still running conclusion is passed over until somebody decides it.
//
// When every push has its own finished run this answers `github.event.before`,
// the answer before this half existed. A re-run in progress on an ancestor is
// passed over, so the range can only grow: the failure direction is testing a
// commit twice, never skipping one.
//
// ⛔ NO BASE IS AN ANSWER, the empty string, and every reader takes it as "run
// everything": the paths filter is skipped (ci.yml THE FILTER CONTRACT half 1),
// Test Core takes the full package list (select-shard-packages.sh) and the
// queue probe says NOT COVERED. Nothing falls back to `github.event.before`,
// which is the one spelling that can skip a commit. `pushBaseWiring` reds when
// ci.yml reads that field again.
//
// ONE GAP, stated: a re-run started by a person through "Re-run all jobs" on a
// run the group had replaced gets its own group (HALF 1) and tests only its own
// push. That is the behaviour before this half and it loses nothing.

// The conclusions that make a push run a diff base, and how far back the
// resolver looks: 100 first-parent commits and 200 completed push runs.
export const PUSH_BASE_CONCLUSIONS = Object.freeze(['success', 'failure']);
export const PUSH_BASE_WINDOW = 100;
export const PUSH_BASE_RUN_PAGES = 2;
// The two jobs that must have answered, by check-run name, and how many runs'
// jobs are read before the answer is "no base".
export const PUSH_BASE_VERDICT_JOBS = Object.freeze(['Test Core', 'Test UI']);
export const PUSH_BASE_JOB_READS = 10;

// The rule, over what was read. `history[0]` is the pushed head, then its
// first-parent ancestors. `{ base, distance, runId, reason }`: `base` is '' and
// `reason` says why when no ancestor qualifies.
export function pushBase({ history, runs, workflowFile = 'ci.yml' }) {
  const none = (reason) => ({ base: '', distance: null, runId: null, reason });
  const head = history?.[0] ?? '';
  if (!SHA_RE.test(String(head))) return none(`the pushed head '${head}' is not a 40-hex sha`);
  const verdictOn = new Map();
  for (const run of runs ?? []) {
    if (
      run?.event !== 'push' ||
      run?.head_branch !== 'main' ||
      run?.status !== 'completed' ||
      !PUSH_BASE_CONCLUSIONS.includes(run?.conclusion) ||
      (run?.path !== undefined && !String(run.path).endsWith(`/${workflowFile}`))
    ) {
      continue;
    }
    if (!verdictOn.has(run.head_sha)) verdictOn.set(run.head_sha, run.id);
  }
  for (let distance = 1; distance < history.length; distance += 1) {
    const sha = history[distance];
    if (verdictOn.has(sha)) return { base: sha, distance, runId: verdictOn.get(sha), reason: null };
  }
  return none(
    `none of the ${Math.max(history.length - 1, 0)} first-parent ancestor(s) read for ${short(head)} carries a push run that reached a verdict`
  );
}

// Why the jobs of a finished push run are no verdict of both suites, or null.
export function untestedReason(jobs) {
  for (const name of PUSH_BASE_VERDICT_JOBS) {
    const job = (jobs ?? []).find((j) => j?.name === name);
    if (!job) return `it has no \`${name}\` job`;
    if (job.conclusion !== 'success' && job.conclusion !== 'failure') return `its \`${name}\` concluded ${job.conclusion}`;
    const cut = jobs.find((j) => String(j?.name).startsWith(`${name} (`) && (!j.conclusion || j.conclusion === 'cancelled'));
    if (cut) return `its \`${cut.name}\` concluded ${cut.conclusion}`;
  }
  return null;
}

// `pushBase`, with the jobs of the run it picks read before that run counts. An
// untested run is dropped from the list and the rule is asked again. `readJobs`
// takes a run id; a failed read throws, and both callers fall back on that.
export async function resolvePushBase({ history, runs, readJobs }) {
  let left = runs ?? [];
  for (let read = 0; read < PUSH_BASE_JOB_READS; read += 1) {
    const found = pushBase({ history, runs: left });
    if (!found.base || untestedReason(await readJobs(found.runId)) === null) return found;
    left = left.filter((run) => run?.id !== found.runId);
  }
  return { base: '', distance: null, runId: null, reason: `the ${PUSH_BASE_JOB_READS} nearest finished push runs carry no answer of both suites` };
}

// The first-parent history of `head`, head first, from the commits listing.
// The listing is everything reachable from `head`, newest first; the walk keeps
// the first-parent line and stops where the page does.
export function firstParentLine(head, commits) {
  const bySha = new Map((commits ?? []).map((c) => [c?.sha, c]));
  const line = [];
  for (let at = head; bySha.has(at); at = String(bySha.get(at).parents?.[0]?.sha ?? '')) line.push(at);
  return line;
}

export async function readPushHistory({ repo, token, head, fetchImpl = fetch, budget = boardReadBudget(), window = PUSH_BASE_WINDOW }) {
  const url = `https://api.github.com/repos/${repo}/commits?sha=${head}&per_page=${window}`;
  const read = await readBoard(fetchImpl, url, { headers: apiHeaders(token) }, budget);
  if (!read.ok) throw readFailure(`GET ${url}`, read, budget.policy);
  if (!Array.isArray(read.body)) throw new Error(`GET ${url} answered no commit array`);
  return firstParentLine(head, read.body);
}

// The resolver, as one answer. It never throws: every failure is the empty
// base with its reason, which every reader takes as "run everything".
export async function runPushBase({ after, repo, token, fetchImpl = fetch, sleep } = {}) {
  const none = (reason) => ({ base: '', distance: null, runId: null, reason });
  try {
    if (!repo || !token) throw new Error('GITHUB_REPOSITORY and GITHUB_TOKEN are both required');
    if (!SHA_RE.test(String(after ?? ''))) return none(`the pushed head '${after ?? ''}' is not a 40-hex sha`);
    const budget = boardReadBudget({ sleep });
    const history = await readPushHistory({ repo, token, head: after, fetchImpl, budget });
    if (history.length < 2) return none(`the commits listing for ${short(after)} holds no first-parent ancestor`);
    const runs = await readRuns({ repo, token, file: 'ci.yml', event: 'push', state: 'completed', pages: PUSH_BASE_RUN_PAGES, fetchImpl, budget });
    return await resolvePushBase({ history, runs, readJobs: (runId) => readRunJobs({ repo, token, runId, fetchImpl, budget }) });
  } catch (error) {
    return none(`the push runs on main could not be read (${error.message})`);
  }
}

// The resolver's line and its GITHUB_OUTPUT body.
export function renderPushBase(result, after) {
  const line = result.base
    ? `push-base: ${short(after)} diffs from ${short(result.base)}, ${result.distance} first-parent commit(s) back -- ` +
      `the nearest commit whose push run reached a verdict (run ${result.runId}).`
    : `push-base: NO BASE -- ${result.reason}. This push runs everything.`;
  const output = [
    `base=${result.base}`,
    `distance=${result.distance ?? ''}`,
    `reason=${String(result.reason ?? '').replace(/\s+/g, ' ')}`,
  ];
  return { lines: [line], output: `${output.join('\n')}\n` };
}

// The ci.yml wiring this half depends on, as findings.
export const PUSH_BASE_READERS = Object.freeze([
  // The paths filter's diff base, and the gate that skips the filter on a push with none.
  '          base: ${{ steps.push-base.outputs.base }}',
  "        if: github.event_name == 'pull_request' || (github.event_name == 'push' && steps.push-base.outputs.base != '') || github.event_name == 'merge_group'",
  // The job output every reader outside `filter` takes it from.
  '      push_base: ${{ steps.push-base.outputs.base }}',
  // The queue probe's `--before`.
  '          OS_PUSH_BEFORE: ${{ steps.push-base.outputs.base }}',
]);
export const PUSH_BASE_SHARD_ENV = '          OS_SHARD_PUSH_BEFORE_SHA: ${{ needs.filter.outputs.push_base }}';
export function pushBaseWiring(ciYamlText) {
  const findings = [];
  const where = '.github/workflows/ci.yml';
  const lines = String(ciYamlText).split('\n');
  const code = lines.filter((line) => !/^\s*#/.test(line));
  for (const line of code) {
    if (line.includes('github.event.before')) {
      findings.push(`${where} reads \`github.event.before\`, the previous PUSH, which may be one no run tested: ${line.trim()}`);
    }
  }
  const blocks = jobBlocks(ciYamlText);
  for (const id of ['filter', QUEUE_VERDICT_JOB]) {
    const block = (blocks.get(id) ?? []).filter((line) => !/^\s*#/.test(line));
    if (!block.some((line) => /node scripts\/ci\/scheduled-full-run\.mjs --push-base\b/.test(line))) {
      findings.push(`${where} job \`${id}\` never runs \`scripts/ci/scheduled-full-run.mjs --push-base\``);
    }
    if (!block.some((line) => line === '        id: push-base')) findings.push(`${where} job \`${id}\` has no step with \`id: push-base\``);
  }
  for (const want of PUSH_BASE_READERS) {
    if (!code.includes(want)) findings.push(`${where} does not hold the line: ${want.trim()}`);
  }
  const shardReaders = code.filter((line) => line === PUSH_BASE_SHARD_ENV).length;
  if (shardReaders !== 2) {
    findings.push(`${where} hands the push base to ${shardReaders} Test Core step(s), not to the plan and the shards (2): ${PUSH_BASE_SHARD_ENV.trim()}`);
  }
  return findings;
}

function argValue(argv, flag) {
  const at = argv.indexOf(flag);
  return at === -1 ? '' : String(argv[at + 1] ?? '');
}

// `--json`: stdout carries the one JSON record and nothing else, and the prose
// lines go to stderr -- so a reader can hand stdout to `jq` whatever the gate
// says, and the log still carries every line.
function emit(lines, record, json) {
  for (const line of lines) (json ? console.error : console.log)(line);
  if (json) process.stdout.write(`${JSON.stringify(record)}\n`);
}

async function releaseGate(argv) {
  const releaseCommit = argValue(argv, '--release-commit');
  const requireDistanceZero = argv.includes('--require-distance-zero');
  const json = argv.includes('--json');
  const { exit, lines, verdict } = await runReleaseGate({
    releaseCommit,
    repo: process.env.GITHUB_REPOSITORY ?? '',
    token: process.env.GITHUB_TOKEN ?? '',
    requireDistanceZero,
  });
  emit(lines, releaseGateRecord(verdict, { releaseCommit, requireDistanceZero }), json);
  process.exit(exit);
}

async function queueVerdictCli(argv) {
  const result = await runQueueVerdict({
    before: argValue(argv, '--before'),
    after: argValue(argv, '--after'),
    repo: process.env.GITHUB_REPOSITORY ?? '',
    token: process.env.GITHUB_TOKEN ?? '',
  });
  const { lines, output } = renderQueueVerdict(result);
  for (const line of lines) console.log(line);
  if (process.env.GITHUB_OUTPUT) appendFileSync(process.env.GITHUB_OUTPUT, output);
  if (process.env.GITHUB_STEP_SUMMARY) {
    appendFileSync(process.env.GITHUB_STEP_SUMMARY, `### Queue verdict\n\n${lines.map((line) => `- ${line}`).join('\n')}\n`);
  }
}

async function pushBaseCli(argv) {
  const after = argValue(argv, '--after');
  const result = await runPushBase({ after, repo: process.env.GITHUB_REPOSITORY ?? '', token: process.env.GITHUB_TOKEN ?? '' });
  const { lines, output } = renderPushBase(result, after);
  for (const line of lines) console.log(line);
  if (process.env.GITHUB_OUTPUT) appendFileSync(process.env.GITHUB_OUTPUT, output);
  if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, `### Push base\n\n${lines.map((line) => `- ${line}`).join('\n')}\n`);
}

async function snapshotCommit(argv) {
  const { exit, lines, record } = await runSnapshotCommit({
    from: argValue(argv, '--from'),
    repo: process.env.GITHUB_REPOSITORY ?? '',
    token: process.env.GITHUB_TOKEN ?? '',
  });
  emit(lines, record, argv.includes('--json'));
  process.exit(exit);
}

// ---------------------------------------------------------------------------
// -- The self-test's own battery roster and floor ---------------------------
//
// Same shape as its siblings: what is pinned is the registered NAMES, and each
// count is a FLOOR -- a battery below it means cases stopped running, and the
// remedy is to find what stopped registering, never to lower the number.
const SELF_TEST_BATTERIES = Object.freeze({
  'scheduled-full-run concurrency isolation': 41,
  'scheduled-full-run card identity and de-dup': 47,
  'card refresh: a stale pm:blocked (the measured #23885 sequence)': 22,
  'release gate: the selection rule on the recorded 2026-10-12 listing': 8,
  'release gate: the selection rule on synthetic runs': 31,
  'release gate: the read path retries a transient answer, inside one budget per run': 18,
  'release gate: release.yml wiring': 7,
  'release gate: distance zero and the snapshot commit, machine-readable': 17,
  'the next snapshot card: identity, case and body': 14,
  'release gate: a borrowed push verdict': 21,
  'queue verdict: the push probe': 19,
  'push base: the commit a push run diffs from': 15,
});
const SELF_TEST_BATTERY_FLOOR = 12;
const UNATTRIBUTED_BATTERY = '(no battery open)';

// Returned by `selfTest()` only after its verdict is printed, so a `return`
// that leaves the function early cannot report as a pass.
const SELF_TEST_VERDICT = 'scheduled-full-run self-test reached its verdict';

async function selfTest() {
  const batterySeen = new Map();
  let openBattery = null;
  const battery = (name) => {
    openBattery = name;
  };
  // AWAITS its case. Half the cases below drive `findExistingCard`, which is
  // async because the live caller pages the API; a `check` that only CALLED an
  // async case would register it, return, and let its rejection surface as an
  // unhandled promise -- a self-test that reports a pass while a case failed.
  const check = async (fn) => {
    const b = openBattery ?? UNATTRIBUTED_BATTERY;
    batterySeen.set(b, (batterySeen.get(b) ?? 0) + 1);
    await fn();
  };
  const threw = (fn) => {
    try {
      fn();
      return false;
    } catch {
      return true;
    }
  };
  const threwAsync = async (fn) => {
    try {
      await fn();
      return false;
    } catch {
      return true;
    }
  };

  battery('scheduled-full-run concurrency isolation');

  // -- The reader. It must find the WORKFLOW-level group and refuse a file that
  //    has none, because "no group" would otherwise evaluate to two equal
  //    empty strings and read as a collision that is not there.
  const SAMPLE = [
    'name: X',
    'on:',
    '  push:',
    'concurrency:',
    "  group: g-${{ github.event_name }}-${{ github.ref }}",
    '  cancel-in-progress: true',
    'jobs:',
    '  a:',
    '    concurrency:',
    '      group: job-level-must-not-be-read',
  ].join('\n');
  await check(() => {
    if (readConcurrencyGroup(SAMPLE) !== 'g-${{ github.event_name }}-${{ github.ref }}') {
      throw new Error(`reader: got '${readConcurrencyGroup(SAMPLE)}'`);
    }
  });
  await check(() => {
    if (!threw(() => readConcurrencyGroup('name: X\njobs:\n  a:\n    concurrency:\n      group: g\n'))) {
      throw new Error('reader: a job-level group was read as the workflow-level one');
    }
  });
  await check(() => {
    if (!threw(() => readConcurrencyGroup('concurrency:\n  cancel-in-progress: true\n'))) {
      throw new Error('reader: a `concurrency:` block with no `group:` was accepted');
    }
  });

  // -- The evaluator, including the falls-through and the refusal.
  await check(() => {
    const ctx = eventContext('pull_request', { workflow: 'CI', prNumber: 12 });
    const got = evaluateExpression('github.event.pull_request.number || github.ref', ctx);
    if (got !== '12') throw new Error(`evaluator: expected '12', got '${got}'`);
  });
  await check(() => {
    const ctx = eventContext('push', { workflow: 'CI' });
    const got = evaluateExpression('github.event.pull_request.number || github.ref', ctx);
    if (got !== 'refs/heads/main') throw new Error(`evaluator: '||' did not fall through, got '${got}'`);
  });
  // The context carries each event's REAL payload keys (#25373): `after` on a
  // push, none on schedule/dispatch/queue, and the PR number before it on a PR.
  const KEY = 'github.event.pull_request.number || github.event.after || github.ref';
  await check(() => {
    const got = evaluateExpression(KEY, eventContext('push', { sha: '3'.repeat(40) }));
    if (got !== '3'.repeat(40)) throw new Error(`context: a push did not resolve to its commit, got '${got}'`);
  });
  await check(() => {
    for (const eventName of ['schedule', 'workflow_dispatch']) {
      const got = evaluateExpression(KEY, eventContext(eventName, { sha: '3'.repeat(40) }));
      if (got !== 'refs/heads/main') throw new Error(`context: ${eventName} grew an \`after\`, got '${got}'`);
    }
  });
  await check(() => {
    const got = evaluateExpression(KEY, eventContext('merge_group', { sha: '3'.repeat(40) }));
    if (!got.startsWith('refs/heads/gh-readonly-queue/')) throw new Error(`context: merge_group resolved to '${got}'`);
  });
  await check(() => {
    const got = evaluateExpression(KEY, eventContext('pull_request', { prNumber: 12, sha: '3'.repeat(40) }));
    if (got !== '12') throw new Error(`context: a PR synchronize did not resolve to its number, got '${got}'`);
  });
  await check(() => {
    if (evaluateExpression("'literal'", eventContext('push')) !== 'literal') {
      throw new Error('evaluator: a quoted literal did not evaluate');
    }
  });
  await check(() => {
    for (const outside of ["contains(github.ref, 'main')", "(github.event_name == 'push')", 'github.event_name ==', '!github.ref']) {
      if (!threw(() => evaluateExpression(outside, eventContext('push')))) {
        throw new Error(`evaluator: '${outside}' is outside the grammar and was guessed instead of refused`);
      }
    }
  });
  // `==`, `!=` and `&&`, with GitHub's precedence and its loose equality: the
  // runner hands `run_attempt` over as a string and the key compares it to 1.
  const ATTEMPT_KEY = "github.event.pull_request.number || github.event_name == 'push' && github.run_attempt == 1 && 'main' || github.event.after || github.ref";
  await check(() => {
    const got = evaluateExpression(ATTEMPT_KEY, eventContext('push', { sha: '3'.repeat(40) }));
    if (got !== 'main') throw new Error(`evaluator: a first push attempt resolved to '${got}', not 'main'`);
  });
  await check(() => {
    const got = evaluateExpression(ATTEMPT_KEY, eventContext('push', { sha: '3'.repeat(40), runAttempt: 2 }));
    if (got !== '3'.repeat(40)) throw new Error(`evaluator: a push re-run resolved to '${got}', not its commit`);
  });
  await check(() => {
    const seen = ['schedule', 'workflow_dispatch'].map((e) => evaluateExpression(ATTEMPT_KEY, eventContext(e)));
    if (seen.some((got) => got !== 'refs/heads/main')) throw new Error(`evaluator: schedule/dispatch took the push segment: ${seen}`);
    if (evaluateExpression(ATTEMPT_KEY, eventContext('pull_request', { prNumber: 12 })) !== '12') throw new Error('evaluator: a PR lost its number');
  });
  await check(() => {
    const on = (expression, eventName) => evaluateExpression(expression, eventContext(eventName));
    if (on("github.event_name != 'push'", 'push') !== 'false' || on("github.event_name != 'push'", 'schedule') !== 'true') {
      throw new Error('evaluator: `!=` did not answer false on push and true on schedule');
    }
    if (on("github.event_name == 'PUSH'", 'push') !== 'true') throw new Error('evaluator: string equality must ignore case, as the runner does');
    if (on("github.run_attempt == '1' && 'a' || 'b'", 'push') !== 'a' || on("github.run_attempt == 2 && 'a' || 'b'", 'push') !== 'b') {
      throw new Error('evaluator: `&&` must bind tighter than `||`');
    }
  });
  await check(() => {
    const got = evaluateGroup('ci-${{ github.workflow }}-${{ github.event_name }}', eventContext('schedule', { workflow: 'CI' }));
    if (got !== 'ci-CI-schedule') throw new Error(`evaluator: interpolation produced '${got}'`);
  });

  // -- The verdict. FIRING CONTROL first: the shape this gate exists to
  //    refuse -- today's key with `github.event_name` taken back out -- must
  //    be judged BAD, and it must be judged bad for the schedule/push pair by
  //    name. A gate that only ever reads the good shape is a gate that has
  //    never been shown to fail.
  const BAD = 'ci-${{ github.workflow }}-${{ github.event.pull_request.number || github.ref }}';
  // The #16467 key: event-separated, every push to main in ONE group -- and a
  // re-run of a red push run in that group with them, where the next merge
  // replaces it while it waits.
  const SHARED_PUSH =
    'ci-${{ github.workflow }}-${{ github.event_name }}-${{ github.event.pull_request.number || github.ref }}';
  // The #25373 key: a group per pushed commit, so every merge runs its own
  // push run. The order of 2026-12-23 retired it.
  const PER_COMMIT =
    'ci-${{ github.workflow }}-${{ github.event_name }}-${{ github.event.pull_request.number || github.event.after || github.ref }}';
  const GOOD =
    "ci-${{ github.workflow }}-${{ github.event_name }}-${{ github.event.pull_request.number || github.event_name == 'push' && github.run_attempt == 1 && 'main' || github.event.after || github.ref }}";
  const GOOD_CANCEL = "${{ github.event_name != 'push' }}";
  await check(() => {
    const v = concurrencyVerdict(BAD, { workflow: 'CI' });
    if (v.ok) throw new Error('firing control: the pre-#16467 key was accepted');
  });
  await check(() => {
    const v = concurrencyVerdict(BAD, { workflow: 'CI' });
    if (!v.findings.some((f) => f.includes('`schedule`') && f.includes('`push`'))) {
      throw new Error(`firing control: the schedule/push collision was not named (${v.findings.join(' | ')})`);
    }
  });
  await check(() => {
    const v = concurrencyVerdict(BAD, { workflow: 'CI' });
    if (v.groups.schedule !== v.groups.push) throw new Error('firing control: the two groups were not actually equal');
  });
  await check(() => {
    const v = concurrencyVerdict(SHARED_PUSH, { workflow: 'CI' });
    if (v.ok) throw new Error('firing control: the shared push key (re-runs in the group too) was accepted');
  });
  await check(() => {
    const v = concurrencyVerdict(SHARED_PUSH, { workflow: 'CI' });
    if (!v.findings.some((f) => f.includes("a re-run of a push run shares the pushes' concurrency group"))) {
      throw new Error(`firing control: the push/re-run collision was not named (${v.findings.join(' | ')})`);
    }
  });
  await check(() => {
    // Two findings and no third: the re-run shares the pushes' group, and so
    // the re-runs of two different runs share one with each other.
    const v = concurrencyVerdict(SHARED_PUSH, { workflow: 'CI' });
    if (v.findings.length !== 2 || !v.findings[1].includes('re-runs of two different push runs')) {
      throw new Error(`firing control: expected ONLY the two re-run findings (${v.findings.join(' | ')})`);
    }
  });
  await check(() => {
    const v = concurrencyVerdict(PER_COMMIT, { workflow: 'CI' });
    if (v.findings.length !== 1 || !v.findings[0].includes('two pushes to main land in two concurrency groups')) {
      throw new Error(`firing control: the per-commit key must give ONLY the two-groups finding (${v.findings.join(' | ')})`);
    }
  });
  await check(() => {
    const v = concurrencyVerdict(GOOD, { workflow: 'CI', cancelExpression: GOOD_CANCEL });
    if (!v.ok) throw new Error(`the checked key was rejected: ${v.findings.join(' | ')}`);
  });
  await check(() => {
    const v = concurrencyVerdict(GOOD, { workflow: 'CI' });
    if (v.groups.push !== v.groups.nextPush || v.groups.push !== 'ci-CI-push-main') {
      throw new Error(`the checked key does not put two merges in one group: '${v.groups.push}' and '${v.groups.nextPush}'`);
    }
  });
  await check(() => {
    const v = concurrencyVerdict(GOOD, { workflow: 'CI' });
    if (v.groups.rerun === v.groups.push || v.groups.rerun !== `ci-CI-push-${'1'.repeat(40)}`) {
      throw new Error(`the checked key does not key a re-run on its commit: '${v.groups.rerun}'`);
    }
  });
  await check(() => {
    const v = concurrencyVerdict(GOOD, { workflow: 'CI' });
    if (v.groups.schedule === v.groups.push) throw new Error('the checked key still collapses schedule onto push');
  });
  // `cancel-in-progress`: the literal `true` of before cancels the push run in
  // progress, and a literal `false` stops a pull request's newer head from
  // replacing its stale run. Each is refused by name.
  await check(() => {
    const v = concurrencyVerdict(GOOD, { workflow: 'CI', cancelExpression: 'true' });
    if (v.findings.length !== 1 || !v.findings[0].includes('on a push')) {
      throw new Error(`cancel: a literal true must give ONLY the push finding (${v.findings.join(' | ')})`);
    }
  });
  await check(() => {
    const v = concurrencyVerdict(GOOD, { workflow: 'CI', cancelExpression: 'false' });
    if (v.findings.length !== 4 || !v.findings.every((f) => f.includes('it must stay true off push'))) {
      throw new Error(`cancel: a literal false must be refused on the four other events (${v.findings.join(' | ')})`);
    }
  });
  await check(() => {
    const yml = "concurrency:\n  group: g\n  cancel-in-progress: ${{ github.event_name != 'push' }}\njobs:\n  a:\n    concurrency:\n      cancel-in-progress: true\n";
    if (readCancelInProgress(yml) !== GOOD_CANCEL) throw new Error(`reader: cancel-in-progress read as '${readCancelInProgress(yml)}'`);
    if (!threw(() => readCancelInProgress('concurrency:\n  group: g\njobs:\n  a:\n    concurrency:\n      cancel-in-progress: true\n'))) {
      throw new Error('reader: a job-level cancel-in-progress was read as the workflow-level one');
    }
  });

  // -- NONSENSE CONTROL. A key that separates every event by making every RUN
  //    unique passes the inequalities above and silently disables
  //    `cancel-in-progress` for every event, not only push. It must be refused,
  //    and so must the subtler `github.sha` spelling, which is run-unique on
  //    `schedule` too (each hour's `main` head) although it looks per-commit.
  for (const runUnique of ['ci-${{ github.run_id }}', 'ci-${{ github.event_name }}-${{ github.sha }}']) {
    await check(() => {
      const v = concurrencyVerdict(runUnique, { workflow: 'CI' });
      if (v.ok) throw new Error(`nonsense control: the run-unique key '${runUnique}' was accepted`);
    });
    await check(() => {
      const v = concurrencyVerdict(runUnique, { workflow: 'CI' });
      if (!v.findings.some((f) => f.includes('two `schedule` runs'))) {
        throw new Error(`nonsense control: expected the schedule-stability finding (${v.findings.join(' | ')})`);
      }
    });
  }
  await check(() => {
    // ...and a constant key, the other degenerate direction: every event in one
    // group, which is the collision this gate is about at maximum strength.
    const v = concurrencyVerdict('ci-fixed', { workflow: 'CI' });
    if (v.ok) throw new Error('nonsense control: a constant key was accepted');
  });

  // -- THE REAL FILES. The two workflows are read from disk and judged, so the
  //    gate's production verdict is exercised by its own self-test too.
  for (const file of WATCHED_WORKFLOWS) {
    await check(() => {
      const text = readFileSync(file, 'utf8');
      const v = concurrencyVerdict(readConcurrencyGroup(text), { workflow: file, cancelExpression: readCancelInProgress(text) });
      if (!v.ok) throw new Error(`${file}: ${v.findings.join(' | ')}`);
    });
    await check(() => {
      const group = readConcurrencyGroup(readFileSync(file, 'utf8'));
      const v = concurrencyVerdict(group, { workflow: file });
      if (v.groups.schedule === v.groups.push) {
        throw new Error(`${file}: schedule and push still evaluate to '${v.groups.push}'`);
      }
    });
    await check(() => {
      const group = readConcurrencyGroup(readFileSync(file, 'utf8'));
      const v = concurrencyVerdict(group, { workflow: file });
      if (v.groups.push !== v.groups.nextPush || v.groups.rerun === v.groups.push) {
        throw new Error(`${file}: two merges to main read '${v.groups.push}' and '${v.groups.nextPush}', a re-run '${v.groups.rerun}'`);
      }
    });
  }

  battery('scheduled-full-run card identity and de-dup');

  const ci = cardIdentity('CI');
  const lint = cardIdentity('Lint & Type Check');

  await check(() => {
    if (ci.title !== '4-hourly full run: red on main (CI)') throw new Error(`identity: CI title is '${ci.title}'`);
  });
  await check(() => {
    if (lint.marker !== 'os-4-hourly-full-run-lint-type-check') throw new Error(`identity: lint marker is '${lint.marker}'`);
  });
  await check(() => {
    if (ci.marker === lint.marker || ci.title === lint.title) {
      throw new Error('identity: the two workflows share an identity, so one card would overwrite the other');
    }
  });
  await check(() => {
    if (/[<>]/.test(ci.marker) || /[<>]/.test(lint.marker)) {
      throw new Error('identity: the marker carries an angle bracket, which the body sanitizer eats');
    }
  });
  await check(() => {
    if (!threw(() => cardIdentity(''))) throw new Error('identity: an empty workflow name was accepted');
  });
  await check(() => {
    if (!threw(() => cardIdentity('!!!'))) throw new Error('identity: a name that slugs to nothing was accepted');
  });

  // -- Matching. Both ways in, and the three things that are NOT this card.
  const issue = (n, extra = {}) => ({ number: n, title: 'unrelated', body: '', ...extra });
  await check(() => {
    if (!matchesCard(issue(1, { title: ci.title }), ci)) throw new Error('match: the exact title did not match');
  });
  await check(() => {
    if (!matchesCard(issue(1, { title: `${ci.title} — since 09:00Z` }), ci)) {
      throw new Error('match: a title with a suffix did not match its prefix');
    }
  });
  await check(() => {
    if (!matchesCard(issue(1, { title: 'renamed by a human', body: `x\n${ci.marker}\ny` }), ci)) {
      throw new Error('match: the body marker did not match after a rename');
    }
  });
  await check(() => {
    if (matchesCard(issue(1, { title: ci.title, pull_request: { url: 'u' } }), ci)) {
      throw new Error('match: a PULL REQUEST with the card title matched');
    }
  });
  await check(() => {
    if (matchesCard(issue(1, { title: lint.title, body: lint.marker }), ci)) {
      throw new Error("match: the Lint card matched CI's identity");
    }
  });
  await check(() => {
    if (matchesCard(issue(1), ci)) throw new Error('match: an unrelated issue matched');
  });

  // -- The de-dup decision. The firing control is the pair that matters:
  //    ONE red run with no existing card creates, and the SECOND finds it.
  const page = (items) => async (n) => (n === 1 ? items : []);
  await check(async () => {
    if ((await findExistingCard({ identity: ci, listPage: page([]) })) !== null) {
      throw new Error('de-dup: an empty board reported an existing card');
    }
  });
  const firstCard = { number: 42, title: ci.title, body: ci.marker };
  await check(async () => {
    const found = await findExistingCard({ identity: ci, listPage: page([issue(7), firstCard]) });
    if (found?.number !== 42) throw new Error(`de-dup: the existing card was not found (${found?.number})`);
  });
  await check(async () => {
    const found = await findExistingCard({
      identity: ci,
      listPage: page([{ number: 99, title: ci.title }, firstCard]),
    });
    if (found?.number !== 42) throw new Error(`de-dup: the OLDEST duplicate did not win (${found?.number})`);
  });
  await check(async () => {
    const found = await findExistingCard({ identity: ci, listPage: page([{ number: 42, title: lint.title, body: lint.marker }]) });
    if (found !== null) throw new Error("de-dup: the Lint card was taken for CI's, so one would overwrite the other");
  });
  await check(async () => {
    // A truncated scan cannot establish absence, so it must refuse rather than
    // file. Full pages forever is what that looks like.
    const full = async () => Array.from({ length: 100 }, (_, i) => issue(i + 1));
    if (!(await threwAsync(() => findExistingCard({ identity: ci, listPage: full, maxPages: 3 })))) {
      throw new Error('de-dup: a truncated scan was treated as established absence');
    }
  });
  await check(async () => {
    // ...and a listing that ends exactly on a full page is COMPLETE.
    const pages = [Array.from({ length: 100 }, (_, i) => issue(i + 1)), [firstCard]];
    const found = await findExistingCard({ identity: ci, listPage: async (n) => pages[n - 1] ?? [], maxPages: 3 });
    if (found?.number !== 42) throw new Error('de-dup: a multi-page scan lost the card');
  });

  // -- The cadence (#23880, #25771): each cadence, the back-compat pins for the
  //    card already open under the HOURLY identity (#25438, filed before the
  //    move to every 4 hours), and the refusal of a workflow the closed map
  //    does not name.
  //
  //    THE CHOICE #25771 MADE, pinned here: the identity MOVES to the new
  //    cadence (`4-hourly full run: red on main (CI)`, `os-4-hourly-full-run-ci`)
  //    and the hourly spellings stay READABLE through `CADENCE_PREDECESSORS`.
  //    A new card files under the new identity; the open hourly card is found
  //    by its old title or its old marker, refreshed, and never duplicated.
  const CURRENT_CI_TITLE = '4-hourly full run: red on main (CI)';
  const CURRENT_CI_MARKER = 'os-4-hourly-full-run-ci';
  const CURRENT_CI_MARKER_LINE =
    'os-4-hourly-full-run-ci — machine-findable marker for this generated card. ⛔ Do not delete this line: ' +
    'it is how the 4-hourly full run finds this card instead of filing a new one every 4 hours.';
  // #25438 as it stood on 2026-10-26, byte for byte: title and first body line.
  const OPEN_CI_TITLE = 'hourly full run: red on main (CI)';
  const OPEN_CI_MARKER = 'os-hourly-full-run-ci';
  const OPEN_CI_MARKER_LINE =
    'os-hourly-full-run-ci — machine-findable marker for this generated card. ⛔ Do not delete this line: ' +
    'it is how the hourly full run finds this card instead of filing a new one every hour.';
  const bodiesOf = (identityUnderTest) => [
    renderBody({ identity: identityUnderTest, runUrl: 'u', headSha: 'a', conclusion: 'failure', sweptAt: 't',
      previousGreen: { run_id: 4, head_sha: 'b' }, commits: [{ sha: 'c', title: 'x' }] }),
    renderBody({ identity: identityUnderTest, runUrl: 'u', headSha: 'a', conclusion: 'failure', sweptAt: 't',
      previousGreen: { run_id: 4, head_sha: 'b' }, commits: [] }),
    renderBody({ identity: identityUnderTest, runUrl: 'u', headSha: 'a', conclusion: 'failure', sweptAt: 't', rangeNote: 'n' }),
  ];
  await check(() => {
    if (ci.cadence !== '4-hourly' || ci.title !== CURRENT_CI_TITLE || ci.marker !== CURRENT_CI_MARKER) {
      throw new Error(`cadence: the CI identity is (${ci.cadence}, '${ci.title}', '${ci.marker}'), not the 4-hourly one`);
    }
  });
  await check(() => {
    const legacy = ci.legacy ?? [];
    if (!legacy.some((l) => l.title === OPEN_CI_TITLE && l.marker === OPEN_CI_MARKER)) {
      throw new Error(`cadence: the CI identity lost the hourly spelling #25438 carries (${JSON.stringify(legacy)}) -- that card would be orphaned`);
    }
  });
  await check(() => {
    for (const b of bodiesOf(ci)) {
      if (b.split('\n')[0] !== CURRENT_CI_MARKER_LINE) throw new Error(`cadence: the CI marker line is '${b.split('\n')[0]}'`);
    }
  });
  await check(async () => {
    // #25438 exactly as filed under the hourly identity: found by its title.
    const open = { number: 25438, title: OPEN_CI_TITLE, body: `${OPEN_CI_MARKER_LINE}\n# ${OPEN_CI_TITLE}` };
    const found = await findExistingCard({ identity: cardIdentity('CI'), listPage: page([issue(7), open]) });
    if (found?.number !== 25438) throw new Error(`cadence: #25438 was not found by its hourly title (${found?.number})`);
  });
  await check(async () => {
    // ...and by its hourly marker alone, after a human renamed it.
    const renamed = { number: 25438, title: 'renamed by a human', body: `${OPEN_CI_MARKER_LINE}\n` };
    const found = await findExistingCard({ identity: cardIdentity('CI'), listPage: page([renamed]) });
    if (found?.number !== 25438) throw new Error('cadence: #25438 was not found by its hourly marker alone');
  });
  await check(async () => {
    // A red 4-hourly run REFRESHES #25438 and files no second card; the
    // refreshed body carries the current marker, so it is found by that too.
    const card = { number: 25438, title: OPEN_CI_TITLE, body: `${OPEN_CI_MARKER_LINE}\n# ${OPEN_CI_TITLE}`, labels: [] };
    const filed = [];
    const outcome = await fileOrRefreshCard({
      identity: ci,
      body: bodiesOf(ci)[0],
      ownerRepo: 'objectstack-ai/objectstack',
      listPage: async (n) => (n === 1 ? [card] : []),
      createIssue: async (made) => {
        filed.push(made);
        return { number: 1 };
      },
      updateIssue: async ({ number, body: b }) => {
        if (number === card.number) card.body = b;
      },
      listComments: async () => [],
      getIssue: async () => ({}),
      addLabels: async () => {},
      removeLabel: async () => {},
    });
    if (outcome.action !== 'refreshed' || outcome.number !== 25438 || filed.length !== 0) {
      throw new Error(`cadence: a red 4-hourly run did not refresh #25438 (${outcome.action}, ${outcome.number}, filed ${filed.length})`);
    }
    if (card.body.split('\n')[0] !== CURRENT_CI_MARKER_LINE) throw new Error('cadence: the refreshed #25438 body lost the current marker');
    const again = await findExistingCard({ identity: ci, listPage: page([{ ...card, title: 'renamed by a human' }]) });
    if (again?.number !== 25438) throw new Error('cadence: the refreshed #25438 is not found by the current marker');
  });
  await check(async () => {
    // A legacy spelling is READ, never FILED: an empty board files the new title.
    const filed = [];
    await fileOrRefreshCard({
      identity: ci, body: 'b', ownerRepo: 'objectstack-ai/objectstack',
      listPage: async () => [],
      createIssue: async (made) => {
        filed.push(made);
        return { number: 1 };
      },
      updateIssue: async () => {}, listComments: async () => [], getIssue: async () => ({}),
      addLabels: async () => {}, removeLabel: async () => {},
    });
    if (filed[0]?.title !== CURRENT_CI_TITLE) throw new Error(`cadence: a new card was filed as '${filed[0]?.title}'`);
  });
  await check(async () => {
    // The Lint legacy spelling stays Lint's: CI's hourly card is not Lint's card.
    const found = await findExistingCard({ identity: lint, listPage: page([{ number: 25438, title: OPEN_CI_TITLE, body: OPEN_CI_MARKER_LINE }]) });
    if (found) throw new Error(`cadence: Lint's identity matched CI's hourly card #${found.number}`);
  });
  await check(() => {
    if (lint.cadence !== '4-hourly' || lint.title !== '4-hourly full run: red on main (Lint & Type Check)') {
      throw new Error(`cadence: Lint & Type Check is not 4-hourly ('${lint.title}')`);
    }
    if (!(lint.legacy ?? []).some((l) => l.title === 'hourly full run: red on main (Lint & Type Check)' && l.marker === 'os-hourly-full-run-lint-type-check')) {
      throw new Error('cadence: Lint & Type Check lost its hourly spelling');
    }
  });
  await check(() => {
    for (const b of bodiesOf(ci)) {
      if (/nightly|every night|the night before/.test(b)) throw new Error(`cadence: a 4-hourly card body says nightly:\n${b}`);
      if (/every hour\b|an hour ago|this hourly run/.test(b)) throw new Error(`cadence: a 4-hourly card body still says hourly:\n${b}`);
    }
  });
  for (const file of WATCHED_WORKFLOWS) {
    await check(() => {
      // The cadence the card prints is the cadence the workflow runs.
      const crons = [...readFileSync(file, 'utf8').matchAll(/^\s*-\s*cron:\s*'([^']+)'/gm)].map((m) => m[1]);
      if (crons.length !== 1 || crons[0] !== '0 */4 * * *') {
        throw new Error(`cadence: ${file} declares ${JSON.stringify(crons)}, but CARD_CADENCES says 4-hourly ('0 */4 * * *')`);
      }
    });
  }
  // The NIGHTLY workflows the card watches: each card says nightly, never
  // 4-hourly, and each workflow runs exactly one daily cron.
  const uiCoverage = cardIdentity('UI Coverage');
  await check(() => {
    if (uiCoverage.cadence !== 'nightly' || uiCoverage.title !== 'nightly full run: red on main (UI Coverage)' || uiCoverage.marker !== 'os-nightly-full-run-ui-coverage') {
      throw new Error(`cadence: the UI Coverage identity is (${uiCoverage.cadence}, '${uiCoverage.title}', '${uiCoverage.marker}'), not the nightly one`);
    }
  });
  await check(() => {
    for (const b of bodiesOf(uiCoverage)) {
      if (!/every night/.test(b)) throw new Error(`cadence: a nightly card body does not say nightly:\n${b}`);
      if (/every 4 hours|4 hours ago|every hour\b|an hour ago/.test(b)) throw new Error(`cadence: a nightly card body names another cadence:\n${b}`);
    }
  });
  for (const [file, held] of [
    ['.github/workflows/ui-coverage-nightly.yml', 'UI Coverage'],
    ['.github/workflows/node-floor-nightly.yml', 'Node 22 Floor'],
  ]) {
    await check(() => {
      const text = readFileSync(file, 'utf8');
      const name = /^name:\s*(.+?)\s*$/m.exec(text)?.[1];
      if (name !== held) throw new Error(`cadence: ${file} is named '${name}', not the '${held}' CARD_CADENCES holds`);
      const crons = [...text.matchAll(/^\s*-\s*cron:\s*'([^']+)'/gm)].map((m) => m[1]);
      if (crons.length !== 1 || !/^\d{1,2} \d{1,2} \* \* \*$/.test(crons[0])) {
        throw new Error(`cadence: ${file} declares ${JSON.stringify(crons)}, but CARD_CADENCES says nightly (one daily cron)`);
      }
    });
  }
  await check(() => {
    // Every name the watcher lists has a cadence, and every cadence is watched.
    const text = readFileSync('.github/workflows/scheduled-full-run-card.yml', 'utf8');
    const line = /^\s*workflows:\s*\[(.*)\]\s*$/m.exec(text)?.[1] ?? '';
    const watched = [...line.matchAll(/'([^']+)'/g)].map((m) => m[1]).sort();
    const held = Object.keys(CARD_CADENCES).sort();
    if (JSON.stringify(watched) !== JSON.stringify(held)) {
      throw new Error(`cadence: scheduled-full-run-card.yml watches ${JSON.stringify(watched)}, CARD_CADENCES holds ${JSON.stringify(held)}`);
    }
  });
  await check(() => {
    let message = '';
    try {
      cardIdentity('Spec Coverage');
    } catch (error) {
      message = error.message;
    }
    if (!message.includes('CARD_CADENCES')) {
      throw new Error(`cadence: a workflow outside the map was not refused by name (${message || 'accepted'})`);
    }
  });
  await check(() => {
    const { cadence: _dropped, ...handBuilt } = ci;
    if (!threw(() => renderBody({ identity: handBuilt, runUrl: 'u', headSha: 'a', conclusion: 'failure', sweptAt: 't' }))) {
      throw new Error('cadence: renderBody defaulted the cadence of an identity that carries none');
    }
  });

  // -- THE ACCEPTANCE SHAPE, driven end to end against a mutable board: one red
  //    run files exactly one card, and the NEXT red run refreshes that card and
  //    files no second one. This is the property the filer exists for, and a
  //    de-dup rule that is only ever exercised live gets its first test on the
  //    night it files its duplicate.
  const board = [];
  let nextNumber = 500;
  // None of these cards carries `pm:blocked`, so a refresh must read and
  // write nothing beyond the body: the four block callbacks THROW if reached.
  const unreachable = (name) => async () => {
    throw new Error(`sequence: a refresh of a card that is not pm:blocked called ${name}`);
  };
  const drive = async (identityUnderTest, bodyText) =>
    fileOrRefreshCard({
      identity: identityUnderTest,
      body: bodyText,
      ownerRepo: 'objectstack-ai/objectstack',
      listPage: async (n) => (n === 1 ? board.slice() : []),
      createIssue: async ({ title, body: b, labels }) => {
        const made = { number: (nextNumber += 1), title, body: b, labels };
        board.push(made);
        return made;
      },
      updateIssue: async ({ number, body: b }) => {
        const hit = board.find((i) => i.number === number);
        hit.body = b;
      },
      listComments: unreachable('listComments'),
      getIssue: unreachable('getIssue'),
      addLabels: unreachable('addLabels'),
      removeLabel: unreachable('removeLabel'),
    });

  const firstRun = await drive(ci, 'first body');
  await check(() => {
    if (firstRun.action !== 'filed') throw new Error(`sequence: the first red run did not file (${firstRun.action})`);
    if (board.length !== 1) throw new Error(`sequence: the first red run left ${board.length} card(s)`);
  });
  const secondRun = await drive(ci, 'second body');
  await check(() => {
    if (secondRun.action !== 'refreshed') throw new Error(`sequence: the second red run did not refresh (${secondRun.action})`);
    if (secondRun.number !== firstRun.number) throw new Error('sequence: the refresh went to a different card');
    if (board.length !== 1) throw new Error(`sequence: a second card was filed (board holds ${board.length})`);
    if (board[0].body !== 'second body') throw new Error('sequence: the refresh did not rewrite the body');
  });
  await check(() => {
    if (!board[0].labels?.includes('domain:devx')) throw new Error('sequence: the create did not apply the labels');
  });
  // The OTHER workflow going red in the same hour files its OWN card, and does
  // not overwrite the first. This is the one-card-per-workflow decision, driven.
  const lintRun = await drive(lint, 'lint body');
  await check(() => {
    if (lintRun.action !== 'filed') throw new Error(`sequence: the second workflow refreshed CI's card (${lintRun.action})`);
    if (board.length !== 2) throw new Error(`sequence: expected two cards, board holds ${board.length}`);
    if (board[0].body !== 'second body') throw new Error("sequence: the Lint filer overwrote CI's body");
  });
  await check(() => {
    // ...and a third CI red still refreshes CI's card, with the Lint card now
    // on the board -- the case a title-prefix rule gets wrong if it is loose.
    return drive(ci, 'third body').then((r) => {
      if (r.action !== 'refreshed' || r.number !== firstRun.number || board.length !== 2) {
        throw new Error(`sequence: with both cards open, CI's third red did not refresh its own (${r.action}, ${r.number}, ${board.length})`);
      }
    });
  });

  // -- The body. What is pinned is that the parts a reader needs survive.
  const body = renderBody({
    identity: ci,
    runUrl: 'https://example.invalid/run/5',
    headSha: 'abcdef1234567890',
    conclusion: 'failure',
    sweptAt: '2026-09-08T04:00:00.000Z',
    previousGreen: { run_id: 4, head_sha: '1111111111222222' },
    commits: [{ sha: '9999999999000000', title: 'feat: a thing\n\nbody' }],
    compareUrl: 'https://example.invalid/compare',
  });
  await check(() => {
    if (!body.startsWith(ci.marker)) throw new Error('body: the marker is not the first thing in it');
  });
  await check(() => {
    for (const fragment of ['https://example.invalid/run/5', '9999999999', 'feat: a thing', '1111111111']) {
      if (!body.includes(fragment)) throw new Error(`body: '${fragment}' is missing`);
    }
  });
  await check(() => {
    if (body.includes('\n\nbody')) throw new Error('body: a commit message body leaked past its first line');
  });
  await check(() => {
    const empty = renderBody({
      identity: ci,
      runUrl: 'u',
      headSha: 'a',
      conclusion: 'failure',
      sweptAt: 't',
      previousGreen: { run_id: 4, head_sha: 'b' },
      commits: [],
    });
    if (!empty.includes('FLAKE')) throw new Error('body: an empty commit range did not name the flake reading');
  });
  await check(() => {
    const none = renderBody({
      identity: ci,
      runUrl: 'u',
      headSha: 'a',
      conclusion: 'failure',
      sweptAt: 't',
      rangeNote: 'the compare call failed with HTTP 422',
    });
    if (!none.includes('No commit range could be named') || !none.includes('HTTP 422')) {
      throw new Error("body: a missing range, or the caller's reason for it, was not reported");
    }
  });

  await check(() => {
    const cut = { name: 'Test UI (coverage shard 1/8)', detail: 'The job has exceeded the maximum execution time of 40m0s' };
    const args = { identity: ci, runUrl: 'u', headSha: 'a', conclusion: 'cancelled', sweptAt: 't', rangeNote: 'n' };
    const named = renderBody({ ...args, overLimit: [cut] });
    if (!named.includes(cut.name) || !named.includes(cut.detail)) {
      throw new Error('body: a job cut off by its own limit, or its limit, is not named');
    }
    if (renderBody(args) !== renderBody({ ...args, overLimit: [] }) || renderBody(args).includes('time limit')) {
      throw new Error('body: a run with no job over its limit still carries the time-limit section');
    }
  });

  await check(() => {
    const args = { identity: ci, runUrl: 'u', headSha: 'a', conclusion: 'startup_failure', sweptAt: 't', rangeNote: 'n' };
    if (!renderBody({ ...args, neverStarted: true }).includes('## The run never started\nGitHub ended this run as `startup_failure` before any job of it started')) {
      throw new Error('body: a run that never started is not said to have');
    }
    if (!renderBody({ ...args, neverStarted: true }).includes('or it was cancelled or replaced while it waited, not by a test')) {
      throw new Error('body: a run that never started does not say that it may have been cancelled or replaced');
    }
    if (renderBody(args).includes('never started')) throw new Error('body: a run is said to have never started and nobody read that');
  });

  // ── A STALE `pm:blocked` on the card a refresh rewrites ─────────────────
  battery('card refresh: a stale pm:blocked (the measured #23885 sequence)');
  const OWNER_REPO = 'objectstack-ai/objectstack';
  const CARD_LABELS = ['bug', 'priority:p0', 'domain:devx'];
  // The triage seat's parking comment on #23885 (6215815177), VERBATIM: the
  // line is DECORATED (a bullet and bold), and the comment also names #23908,
  // #23784, #6015 and objectstack-ai/objectui#12666 mid-sentence -- prose,
  // none of them a target.
  const TRIAGE_PARK = [
    '## Triage: `pm:blocked` on #23908 · triage seat · `session_01AavokzJ5DndAwitDXvKy4U` · 2026-10-16T12:46Z',
    '',
    'Triage seat (objectstack-wide, seat post #6015). ⛔ Not a claim, ⛔ not a dispatch.',
    '',
    "- `domain:devx` seat 2's diagnosis `6214926932` reads this red as the Console Pin Gate failing on " +
      '`checkPageComponentViewData`, which #23784 deleted while objectui still imports it. The fix card is ' +
      '#23908 (`domain:spec`, p1), and its objectui half is objectstack-ai/objectui#12666.',
    "- **Blocked-by: #23908.** This line is in a comment because the hourly run rewrites this card's body. " +
      'The card keeps its p1 and `domain:devx`, and closes on the next green hourly run, as its body says.',
    '- If the next hourly run names a second failing job, that job is new work, and this label comes off.',
    '',
  ].join('\n');
  const DIAGNOSIS = '## Diagnosis: the Console Pin Gate is red because #23784 deleted an export objectui still imports';
  const redBody = (sweptAt, headSha) =>
    renderBody({ identity: ci, runUrl: 'https://example.invalid/run/39102557508', headSha, conclusion: 'failure',
      sweptAt, previousGreen: { run_id: 39098000000, head_sha: '8eccf519de' + '0'.repeat(30) },
      commits: [{ sha: headSha, title: 'feat(spec)!: a retirement that edits a cli test' }] });
  const OLD_BODY = redBody('2026-10-16T11:27:26.000Z', 'a35f7a6764' + '0'.repeat(30));
  const NEW_BODY = redBody('2026-10-18T06:30:24.000Z', '14a8bd2693' + '0'.repeat(30));
  const notFound = (message) => Object.assign(new Error(message), { status: 404 });
  // ONE card on the board, its thread, the state of every other issue, and a
  // log of every call the refresh makes, in order.
  const blockBoard = ({
    labels = [...CARD_LABELS, BLOCKED_LABEL], assignees = [], comments = [], states = {}, cardBody = OLD_BODY,
    commentPages = null, failComments = null, failAdd = null, failRemove = null, pulls = {},
  } = {}) => {
    const card = { number: 23885, title: OPEN_CI_TITLE, body: cardBody,
      labels: labels.map((name) => ({ name })), assignees: assignees.map((login) => ({ login })) };
    const calls = [];
    const callbacks = {
      ownerRepo: OWNER_REPO,
      listPage: async (n) => (n === 1 ? [card] : []),
      createIssue: async () => {
        throw new Error('a refresh case filed a card');
      },
      updateIssue: async ({ number, body: b }) => {
        calls.push(`updateIssue #${number}`);
        card.body = b;
      },
      listComments: async ({ number, page }) => {
        calls.push(`listComments #${number} p${page}`);
        if (failComments) throw failComments;
        if (commentPages) return commentPages(page);
        return page === 1 ? comments.map((c) => ({ body: c })) : [];
      },
      getIssue: async ({ repo, number }) => {
        calls.push(`getIssue ${repo}#${number}`);
        const state = states[`${repo}#${number}`];
        if (!state) throw notFound('Not Found');
        // A number in `pulls` is a PR, answered in the issues API's PR shape.
        const pr = Object.hasOwn(pulls, `${repo}#${number}`) ? { pull_request: { merged_at: pulls[`${repo}#${number}`] } } : {};
        return { state, closed_at: state === 'closed' ? '2026-10-16T13:20:00Z' : null, ...pr };
      },
      addLabels: async ({ number, labels: add }) => {
        calls.push(`addLabels #${number} ${add.join(',')}`);
        if (failAdd) throw failAdd;
        for (const name of add) if (!card.labels.some((l) => l.name === name)) card.labels.push({ name });
      },
      removeLabel: async ({ number, name }) => {
        calls.push(`removeLabel #${number} ${name}`);
        if (failRemove) throw failRemove;
        const at = card.labels.findIndex((l) => l.name === name);
        if (at === -1) throw notFound('Label does not exist');
        card.labels.splice(at, 1);
      },
    };
    return {
      card,
      calls,
      callbacks,
      names: () => card.labels.map((l) => l.name).sort().join(','),
      refresh: (bodyText = NEW_BODY) => fileOrRefreshCard({ identity: ci, body: bodyText, ...callbacks }),
    };
  };
  const sorted = (list) => [...list].sort().join(',');
  const labelCalls = (calls) => calls.filter((c) => c.startsWith('addLabels') || c.startsWith('removeLabel'));
  const untouched = (b, outcome, verdict) => {
    if (outcome.action !== 'refreshed' || outcome.block !== verdict) {
      throw new Error(`expected a refresh judged '${verdict}', got ${outcome.action} '${outcome.block}' (${outcome.blockSummary})`);
    }
    if (labelCalls(b.calls).length > 0) throw new Error(`'${verdict}' wrote labels: ${labelCalls(b.calls).join(' | ')}`);
    if (b.names() !== sorted([...CARD_LABELS, BLOCKED_LABEL]) && verdict !== 'not-blocked') {
      throw new Error(`'${verdict}' changed the label set to ${b.names()}`);
    }
  };

  // THE MEASURED SEQUENCE: blocked on #23908 by a comment, #23908 closed, a
  // NEW red, then the refresh.
  const measured = blockBoard({ comments: [DIAGNOSIS, TRIAGE_PARK],
    states: { 'objectstack-ai/objectstack#23908': 'closed' } });
  const measuredOutcome = await measured.refresh();
  await check(() => {
    if (measuredOutcome.action !== 'refreshed' || measuredOutcome.block !== 'expired') {
      throw new Error(`measured: expected a refresh judged 'expired', got ${measuredOutcome.action} '${measuredOutcome.block}' (${measuredOutcome.blockSummary})`);
    }
    if (measured.names() !== sorted([...CARD_LABELS, QUEUE_LABEL])) {
      throw new Error(`measured: the card should hold its three grade labels and ${QUEUE_LABEL}, holds ${measured.names()}`);
    }
  });
  await check(() => {
    // The two write verbs and nothing else, in this order, and BEFORE the body.
    const writes = measured.calls.filter((c) => !c.startsWith('listComments') && !c.startsWith('getIssue'));
    const want = [`addLabels #23885 ${QUEUE_LABEL}`, `removeLabel #23885 ${BLOCKED_LABEL}`, 'updateIssue #23885'];
    if (writes.join(' | ') !== want.join(' | ')) throw new Error(`measured: the writes were ${writes.join(' | ')}`);
  });
  await check(() => {
    // The decorated line is read; the four mid-sentence refs are not.
    const reads = measured.calls.filter((c) => c.startsWith('getIssue'));
    if (reads.join(' | ') !== 'getIssue objectstack-ai/objectstack#23908') {
      throw new Error(`measured: expected exactly the #23908 read, got ${reads.join(' | ') || 'none'}`);
    }
  });
  await check(() => {
    const lines = measured.card.body.split('\n');
    if (lines[0] !== CURRENT_CI_MARKER_LINE) throw new Error('measured: the refreshed body lost its marker line');
    if (lines.at(-1) !== CARD_FOOTER) throw new Error('measured: the note was not placed above the footer');
    for (const line of NEW_BODY.split('\n')) {
      if (!lines.includes(line)) throw new Error(`measured: the refreshed body dropped '${line}'`);
    }
    const note = lines.find((l) => l.startsWith('## State:')) ?? '';
    if (!note.includes(`\`${BLOCKED_LABEL}\` → \`${QUEUE_LABEL}\``) || !measured.card.body.includes('#23908 (closed')) {
      throw new Error(`measured: the body does not say the card moved, and why:\n${measured.card.body}`);
    }
  });
  await check(() => {
    // The note never becomes a marker for the reader it reports on.
    const read = blockerTargetsFor({ number: 23885, body: measured.card.body }, [], OWNER_REPO);
    if (read.length > 0) throw new Error(`measured: the refreshed body reads as a Blocked-by line (${read.map((r) => r.key).join(', ')})`);
  });
  await check(async () => {
    // The patrol agrees: on the same card H19 reports the block as outlived.
    // The refresh never releases a card the patrol would not call expired.
    const before = blockBoard({ comments: [DIAGNOSIS, TRIAGE_PARK], states: { 'objectstack-ai/objectstack#23908': 'closed' } });
    const judged = await judgeCardBlock({ issue: before.card, ownerRepo: OWNER_REPO, ...before.callbacks });
    if (judged.verdict !== 'expired') throw new Error(`patrol: the judgement alone said '${judged.verdict}'`);
    if (h19BlockOutlivedBlocker(before.card, judged.resolutions, OWNER_REPO) === null) {
      throw new Error('patrol: H19 does not call this block outlived, so the refresh released a card the patrol would hold');
    }
  });
  await check(async () => {
    // The NEXT red finds a `pm:queue` card: nothing read, no label, no note.
    const at = measured.calls.length;
    const next = await measured.refresh(NEW_BODY.replace('06:30:24', '07:30:00'));
    const after = measured.calls.slice(at);
    if (next.block !== 'not-blocked' || after.join(' | ') !== 'updateIssue #23885') {
      throw new Error(`measured: the next refresh did more than rewrite the body (${next.block}: ${after.join(' | ')})`);
    }
    if (measured.card.body.includes('## State:')) throw new Error('measured: the next refresh repeated the note');
  });

  // THE CONTROL: the same card, the blocker still OPEN -- the hourly reds are
  // the blocked failure itself, and the card stays `pm:blocked`.
  await check(async () => {
    const b = blockBoard({ comments: [DIAGNOSIS, TRIAGE_PARK], states: { 'objectstack-ai/objectstack#23908': 'open' } });
    untouched(b, await b.refresh(), 'held');
    if (b.card.body !== NEW_BODY) throw new Error('control: a held block wrote a note into the body');
  });
  // A mid-sentence mention is prose, never a marker.
  await check(async () => {
    const b = blockBoard({
      comments: [DIAGNOSIS, 'Seats park the `Blocked-by: #23908` line in comments, and the fix card is #23908.'],
      states: { 'objectstack-ai/objectstack#23908': 'closed' },
    });
    untouched(b, await b.refresh(), 'no-target');
    if (b.calls.some((c) => c.startsWith('getIssue'))) throw new Error('mid-sentence: a prose ref was resolved');
  });
  // Two targets, one still open: held, and BOTH were read.
  await check(async () => {
    const b = blockBoard({
      comments: [TRIAGE_PARK, 'Blocked-by: #24295'],
      states: { 'objectstack-ai/objectstack#23908': 'closed', 'objectstack-ai/objectstack#24295': 'open' },
    });
    untouched(b, await b.refresh(), 'held');
    if (b.calls.filter((c) => c.startsWith('getIssue')).length !== 2) throw new Error('two targets: not both were read');
  });
  // A card that is not `pm:blocked`: zero reads, zero label writes.
  await check(async () => {
    const b = blockBoard({ labels: [...CARD_LABELS, QUEUE_LABEL], comments: [TRIAGE_PARK],
      states: { 'objectstack-ai/objectstack#23908': 'closed' } });
    untouched(b, await b.refresh(), 'not-blocked');
    if (b.calls.join(' | ') !== 'updateIssue #23885') throw new Error(`not blocked: the refresh made ${b.calls.join(' | ')}`);
    if (b.names() !== sorted([...CARD_LABELS, QUEUE_LABEL])) throw new Error(`not blocked: labels became ${b.names()}`);
  });
  // An UNREAD target (cross-repo, 404 to this token) is never read as closed.
  await check(async () => {
    const b = blockBoard({ comments: ['Blocked-by: objectstack-ai/objectui#12666'] });
    untouched(b, await b.refresh(), 'held');
    if (!b.calls.includes('getIssue objectstack-ai/objectui#12666')) throw new Error('unread: the cross-repo target was not asked of its own repo');
  });
  // CONTROL: a cross-repo target read CLOSED holds the card too. Closed THERE
  // is merged upstream, not consumable HERE through the `.objectui-sha` pin, so
  // the next hourly red is the same failure -- alone, or beside a closed LOCAL
  // target, and named on the summary row as the reason.
  await check(async () => {
    const b = blockBoard({ comments: ['Blocked-by: objectstack-ai/objectui#12666'],
      states: { 'objectstack-ai/objectui#12666': 'closed' } });
    const outcome = await b.refresh();
    untouched(b, outcome, 'held');
    if (!outcome.blockSummary.includes('objectstack-ai/objectui#12666 closed upstream (not an unlock criterion for this consumer)')) {
      throw new Error(`cross-repo: the summary does not name the upstream closure as the reason (${outcome.blockSummary})`);
    }
    if (b.card.body !== NEW_BODY) throw new Error('cross-repo: a held block wrote a note into the body');
    const mixed = blockBoard({ comments: [TRIAGE_PARK, 'Blocked-by: objectstack-ai/objectui#12666'],
      states: { 'objectstack-ai/objectstack#23908': 'closed', 'objectstack-ai/objectui#12666': 'closed' } });
    untouched(mixed, await mixed.refresh(), 'held');
  });
  // An `Unlock-action:` line names an unlock other than closure: held, even
  // with every target closed and local.
  await check(async () => {
    const b = blockBoard({ comments: [TRIAGE_PARK, '- `Unlock-action: re-check #23908 when label pm:queue present`'],
      states: { 'objectstack-ai/objectstack#23908': 'closed' } });
    const outcome = await b.refresh();
    untouched(b, outcome, 'held');
    if (!outcome.blockSummary.includes('Unlock-action: re-check #23908 when label pm:queue present')) {
      throw new Error(`unlock-action: the summary does not name the line it held on (${outcome.blockSummary})`);
    }
    const inBody = blockBoard({ cardBody: `${OLD_BODY}\nUnlock-action: re-check PR #24305`, comments: [TRIAGE_PARK],
      states: { 'objectstack-ai/objectstack#23908': 'closed' } });
    untouched(inBody, await inBody.refresh(), 'held');
  });
  // A thread that cannot be read could hide an OPEN blocker: unjudged.
  await check(async () => {
    const b = blockBoard({ failComments: new Error('HTTP 502'), states: { 'objectstack-ai/objectstack#23908': 'closed' } });
    untouched(b, await b.refresh(), 'unjudged');
    if (b.card.body !== NEW_BODY) throw new Error('unreadable thread: the body was not refreshed as usual');
  });
  // ...and so could a thread longer than the read's bound.
  await check(async () => {
    const b = blockBoard({ commentPages: () => Array.from({ length: 100 }, () => ({ body: 'Blocked-by: #23908' })),
      states: { 'objectstack-ai/objectstack#23908': 'closed' } });
    untouched(b, await b.refresh(), 'unjudged');
  });
  // Assigned: the release is the holder's act. No label; the body says why.
  await check(async () => {
    const b = blockBoard({ assignees: ['sunhaolin'], comments: [TRIAGE_PARK],
      states: { 'objectstack-ai/objectstack#23908': 'closed' } });
    untouched(b, await b.refresh(), 'assigned');
    if (!b.card.body.includes('`sunhaolin`') || b.card.body.includes('moved by this refresh')) {
      throw new Error(`assigned: the body does not name the holder, or claims a move:\n${b.card.body}`);
    }
  });
  // A line a seat wrote into the OLD body is read too (both channels).
  await check(async () => {
    const b = blockBoard({ cardBody: `${OLD_BODY}\nBlocked-by: #23908`,
      states: { 'objectstack-ai/objectstack#23908': 'closed' } });
    if ((await b.refresh()).block !== 'expired') throw new Error('body channel: a body-borne line was not read');
  });
  // A park on a PR (#27846): triage names the PR itself, and the issues API
  // answers it `closed` whether it merged or was abandoned. MERGED releases
  // the card, in either channel; closed UNMERGED holds it and says why; OPEN
  // holds it.
  await check(async () => {
    const PR = 'objectstack-ai/objectstack#24305';
    for (const where of [{ cardBody: `${OLD_BODY}\nBlocked-by: #24305` }, { comments: ['- **Blocked-by: #24305.**'] }]) {
      const b = blockBoard({ ...where, states: { [PR]: 'closed' }, pulls: { [PR]: '2026-10-16T13:20:00Z' } });
      const outcome = await b.refresh();
      if (outcome.block !== 'expired' || b.names() !== sorted([...CARD_LABELS, QUEUE_LABEL])) {
        throw new Error(`merged PR: expected the card released, got '${outcome.block}' holding ${b.names()}`);
      }
      // The note and the log name the PR by its MERGE, never as a bare close (#28033).
      if (!b.card.body.includes('#24305 (merged 2026-10-16T13:20:00Z)') || b.card.body.includes('#24305 (closed')) {
        throw new Error(`merged PR: the note does not name the merge:\n${b.card.body}`);
      }
      if (!outcome.blockSummary.includes('#24305 merged')) {
        throw new Error(`merged PR: the summary does not name the merge (${outcome.blockSummary})`);
      }
    }
    const abandoned = blockBoard({ cardBody: `${OLD_BODY}\nBlocked-by: #24305`,
      states: { [PR]: 'closed' }, pulls: { [PR]: null } });
    const held = await abandoned.refresh();
    untouched(abandoned, held, 'held');
    if (!held.blockSummary.includes('#24305 closed unmerged')) {
      throw new Error(`unmerged PR: the summary does not name the abandoned PR as the reason (${held.blockSummary})`);
    }
    if (abandoned.card.body !== NEW_BODY) throw new Error('unmerged PR: a held block wrote a note into the body');
    const open = blockBoard({ cardBody: `${OLD_BODY}\nBlocked-by: #24305`, states: { [PR]: 'open' }, pulls: { [PR]: null } });
    untouched(open, await open.refresh(), 'held');
  });
  // A card naming only itself names no blocker.
  await check(async () => {
    const b = blockBoard({ comments: ['Blocked-by: #23885'], states: { 'objectstack-ai/objectstack#23885': 'open' } });
    untouched(b, await b.refresh(), 'no-target');
  });
  // `pm:blocked` already gone when the remove lands: the wanted state, no throw.
  await check(async () => {
    const b = blockBoard({ comments: [TRIAGE_PARK], states: { 'objectstack-ai/objectstack#23908': 'closed' },
      failRemove: notFound('Label does not exist') });
    if ((await b.refresh()).block !== 'expired' || !b.card.body.includes('moved by this refresh')) {
      throw new Error('remove 404: a label already removed by a seat failed the refresh');
    }
  });
  // A label write that FAILS throws before the body is touched.
  await check(async () => {
    const b = blockBoard({ comments: [TRIAGE_PARK], states: { 'objectstack-ai/objectstack#23908': 'closed' },
      failAdd: Object.assign(new Error('Resource not accessible by integration'), { status: 403 }) });
    if (!(await threwAsync(() => b.refresh()))) throw new Error('add failure: a failed label write did not throw');
    if (b.calls.includes('updateIssue #23885') || b.card.body !== OLD_BODY) {
      throw new Error('add failure: the body said the card moved, after a label write that failed');
    }
  });
  // Wiring: a missing callback or repo refuses before anything is read.
  await check(async () => {
    const b = blockBoard();
    const { listComments: _dropped, ...partial } = b.callbacks;
    let message = '';
    try {
      await fileOrRefreshCard({ identity: ci, body: NEW_BODY, ...partial });
    } catch (error) {
      message = error.message;
    }
    if (!message.includes('listComments') || b.calls.length > 0) {
      throw new Error(`wiring: a missing listComments was not refused by name before any call (${message || 'accepted'})`);
    }
    if (!(await threwAsync(() => fileOrRefreshCard({ identity: ci, body: NEW_BODY, ...b.callbacks, ownerRepo: undefined })))) {
      throw new Error('wiring: a missing ownerRepo was accepted');
    }
  });

  // ── HALF 3: the release gate ────────────────────────────────────────────
  battery('the next snapshot card: identity, case and body');
  {
    const snap = snapshotCardIdentity();
    await check(() => {
      if (snap.title !== 'next snapshot lane: unexpected refusal or publish failure' || snap.marker !== 'os-next-snapshot-lane-card') {
        throw new Error(`snapshot card: identity is '${snap.title}' / '${snap.marker}'`);
      }
    });
    await check(() => {
      if (/[<>]/.test(snap.marker) || /[<>]/.test(snap.title)) throw new Error('snapshot card: an angle bracket in the identity, which the body sanitizer eats');
    });
    await check(() => {
      if (snap.title === ci.title || snap.marker === ci.marker || snap.marker === lint.marker) throw new Error('snapshot card: shares an identity with a full-run card');
    });
    await check(() => {
      if (!matchesCard({ title: snap.title, body: 'x' }, snap) || !matchesCard({ title: 'renamed', body: `${snap.marker} — marker` }, snap)) {
        throw new Error('snapshot card: the title or the marker alone does not match it');
      }
      if (matchesCard({ title: snap.title, body: 'x', pull_request: {} }, snap)) throw new Error('snapshot card: a PR titled like it matched');
    });
    // The case: a refusal, a failure and a part-way cancel file, everything else files nothing.
    await check(() => {
      if (snapshotCardCase({ preflightResult: 'failure', preflightRefusal: '', snapshotResult: 'skipped' }) !== 'refusal') throw new Error('case: an unexpected refusal did not file');
    });
    await check(() => {
      for (const kind of SNAPSHOT_EXPECTED_REFUSALS) {
        if (snapshotCardCase({ preflightResult: 'failure', preflightRefusal: kind, snapshotResult: 'skipped' }) !== null) throw new Error(`case: the expected refusal '${kind}', refused loudly on a dispatch, filed`);
        if (snapshotCardCase({ preflightResult: 'success', preflightRefusal: kind, snapshotResult: 'skipped' }) !== null) throw new Error(`case: the quiet skip '${kind}' filed`);
      }
    });
    await check(() => {
      if (snapshotCardCase({ preflightResult: 'success', preflightRefusal: '', snapshotResult: 'failure' }) !== 'publish-failure') throw new Error('case: a publish failure after the approval did not file');
    });
    await check(() => {
      for (const snapshotResult of ['success', 'skipped', 'cancelled']) {
        if (snapshotCardCase({ preflightResult: 'success', preflightRefusal: '', snapshotResult }) !== null) throw new Error(`case: a ${snapshotResult} snapshot job filed`);
      }
      if (snapshotCardCase({ preflightResult: 'success', snapshotResult: 'failure', snapshotRefusal: 'automatic-withheld' }) !== null) throw new Error('snapshotCardCase: a withheld automatic run would rewrite the card');
      if (snapshotCardCase({ preflightResult: 'success', snapshotResult: 'cancelled', version: '19.1.0-next.20261228.1' }) !== 'publish-cancelled') throw new Error('case: a job cancelled after its version step filed nothing');
      if (snapshotCardCase({ preflightResult: 'success', snapshotResult: 'success', version: '19.1.0-next.20261228.1' }) !== null) throw new Error('case: a success with a version filed');
      if (snapshotCardCase({ preflightResult: 'skipped', preflightRefusal: '', snapshotResult: 'skipped' }) !== null) throw new Error('case: a run where the preflight never ran filed');
    });
    // The body: the reason, the run link, the candidate commit, the case, and
    // the partial-publish rule in the publish-failure body.
    const at = { identity: snap, runUrl: 'https://github.com/o/r/actions/runs/1', commit: 'a'.repeat(40), event: 'schedule', sweptAt: '2026-11-06T01:20:00.000Z' };
    await check(() => {
      const body = renderSnapshotCardBody({ ...at, kind: 'refusal', reason: 'snapshot preflight NOT MEASURED -- npm could not be read' });
      for (const needle of [snap.marker, `# ${snap.title}`, '[run log](https://github.com/o/r/actions/runs/1)', `\`${'a'.repeat(40)}\``, 'NOT MEASURED -- npm could not be read', 'case `refusal`', 'the daily schedule', SNAPSHOT_CARD_FOOTER]) {
        if (!body.includes(needle)) throw new Error(`body (refusal): missing ${needle}`);
      }
      if (!body.endsWith(SNAPSHOT_CARD_FOOTER)) throw new Error('body (refusal): the footer is not the last line');
    });
    await check(() => {
      const body = renderSnapshotCardBody({ ...at, kind: 'publish-failure', event: 'workflow_dispatch', reason: 'changeset publish exited 1', version: '18.4.0-next.20261106.1' });
      for (const needle of ['FRESH, COMPLETE snapshot with a new number', 'Never\nrepublish into the half-published version', 'never touch `latest`', 'case `publish-failure`', 'a dispatch', 'changeset publish exited 1', 'Snapshot version: `18.4.0-next.20261106.1`', 'MAY be on npm']) {
        if (!body.includes(needle)) throw new Error(`body (publish-failure): missing ${needle}`);
      }
    });
    await check(() => {
      const at2 = { ...at, kind: 'publish-failure', reason: '', version: '' };
      const automatic = renderSnapshotCardBody({ ...at2, publishMode: 'automatic' });
      const approved = renderSnapshotCardBody(at2);
      if (!automatic.includes('## The automatic publish FAILED') || automatic.includes('The maintainer approved the snapshot')) throw new Error('body (publish-failure, automatic): it claims an approval nobody gave');
      if (!approved.includes('## The publish FAILED after the approval') || approved.includes('with no approval, and')) throw new Error('body (publish-failure, approval): the approval is not said');
    });
    await check(() => {
      const args = { ...at, kind: 'publish-cancelled', reason: '', version: '19.1.0-next.20261228.1' };
      for (const publishMode of ['automatic', 'approval']) {
        const body = renderSnapshotCardBody({ ...args, publishMode });
        for (const needle of ['## The publish was CANCELLED part way', 'was cancelled -- possibly', 'it met its own time limit', '`19.1.0-next.20261228.1` -- the version step ran', 'case `publish-cancelled`', 'FRESH, COMPLETE snapshot']) {
          if (!body.includes(needle)) throw new Error(`body (publish-cancelled, ${publishMode}): missing ${needle}`);
        }
        if (body.includes('FAILED')) throw new Error('body (publish-cancelled): it says the job failed');
      }
    });
    await check(() => {
      // A snapshot job that failed BEFORE the version step: the card says nothing reached npm, and gives the default reason.
      const body = renderSnapshotCardBody({ ...at, kind: 'publish-failure', reason: '', version: '' });
      if (!body.includes('The version step did not run: nothing reached npm') || !body.includes('the failing step is in the run log') || body.includes('MAY be on npm')) throw new Error('body (publish-failure, before the version step): the no-publish reading is not said');
    });
    await check(() => {
      const body = renderSnapshotCardBody({ ...at, kind: 'refusal', reason: '', commit: '' });
      if (!body.includes('no reason was recorded') || !body.includes('none selected')) throw new Error('body: an empty reason or commit is not said');
    });
    await check(() => {
      if (!threw(() => renderSnapshotCardBody({ ...at, kind: 'success', reason: 'x' }))) throw new Error('body: a kind this card never files was rendered');
    });
    await check(() => {
      const body = renderSnapshotCardBody({ ...at, kind: 'refusal', reason: 'r' });
      const noted = withBlockNote(body, ['NOTE'], snap.footer);
      const lines = noted.split('\n');
      if (lines.at(-1) !== snap.footer || lines.at(-2) !== 'NOTE') throw new Error("body: the block note does not sit directly above this card's own footer");
    });
  }

  battery('release gate: the selection rule on the recorded 2026-10-12 listing');
  // Read through the module's own location, never the cwd: the fixture is
  // evidence recorded from the Actions API, and its provenance line says how.
  const recorded = JSON.parse(
    readFileSync(fileURLToPath(new URL('../fixtures/release-full-battery/runs-2026-10-12.json', import.meta.url)), 'utf8')
  );
  // A listing does not say why a run was cancelled: every one recorded here was stopped
  // by a newer push, as rule 2's reader would answer.
  for (const r of Object.values(recorded.runs).flat()) if (r.conclusion === 'cancelled') r.overLimit = [];
  // The recording holds runs of exactly the two workflows the roster names.
  // The cases below judge those two, EXPLICITLY -- the roster, not the
  // fixture, decides what a release reads -- and the firing control after the
  // first pins that the default roster reads both of them and nothing else.
  const recordedWorkflows = RELEASE_GATE_WORKFLOWS.filter(({ file }) => Object.hasOwn(recorded.runs, file));
  const recordedVerdict = (fromIndex) =>
    releaseGateVerdict({ history: recorded.firstParent.slice(fromIndex), runsByWorkflow: recorded.runs, workflows: recordedWorkflows });
  await check(() => {
    if (recordedWorkflows.map((w) => w.file).join(',') !== 'ci.yml,lint.yml') {
      throw new Error(`recorded: the fixture names ${Object.keys(recorded.runs).join(', ')}; the recorded cases below judge ci.yml and lint.yml`);
    }
  });
  await check(() => {
    // FIRING CONTROL for the roster: over the SAME recording with lint.yml's
    // runs taken away, the default roster refuses release commit 0524c1619b
    // naming Lint & Type Check alone -- the second workflow is read, and a
    // workflow with no run is a refusal. With the recording whole it passes,
    // so the default roster reads no workflow the recording lacks.
    const { 'lint.yml': _lintRuns, ...withoutLint } = recorded.runs;
    const v = releaseGateVerdict({ history: recorded.firstParent, runsByWorkflow: withoutLint });
    if (v.ok || v.refusals.length !== 1 || !v.refusals[0].startsWith('Lint & Type Check: no completed')) {
      throw new Error(`recorded: the default roster must refuse for Lint & Type Check alone, got ${v.refusals.join(' | ')}`);
    }
    const whole = releaseGateVerdict({ history: recorded.firstParent, runsByWorkflow: recorded.runs });
    if (!whole.ok) throw new Error(`recorded: the default roster must pass 0524c1619b on the whole recording, refused: ${whole.refusals.join(' | ')}`);
  });
  await check(() => {
    // Release commit 0524c1619b: both workflows' nearest verdict is green.
    const v = recordedVerdict(0);
    if (!v.ok) throw new Error(`recorded: 0524c1619b should pass, refused: ${v.refusals.join(' | ')}`);
  });
  await check(() => {
    // ...and on 712361b7a8 CI carries a push success (07:57) AND a schedule
    // success (08:15): the NEWER of the two is named.
    const chosen = selectFullBatteryRun({ history: recorded.firstParent, runs: recorded.runs['ci.yml'], workflowFile: 'ci.yml' });
    if (chosen?.run.id !== 38222448090 || chosen.distance !== 3) {
      throw new Error(`recorded: expected CI run 38222448090 at distance 3, got ${chosen?.run.id} at ${chosen?.distance}`);
    }
  });
  await check(() => {
    // The commit 2 back (eede467f3d) carries only a CANCELLED push run in both
    // workflows: it is passed over, never read as a refusal.
    const chosen = selectFullBatteryRun({ history: recorded.firstParent, runs: recorded.runs['lint.yml'], workflowFile: 'lint.yml' });
    if (chosen?.run.id !== 38223935346) throw new Error(`recorded: expected Lint run 38223935346, got ${chosen?.run.id}`);
  });
  await check(() => {
    // FIRING CONTROL on real data. Release commit 19805d8956 (index 5): its own
    // push run was cancelled, its hourly CI run concluded failure -> refused,
    // naming CI and that run; Lint's nearest verdict (1f312fdfa6, 6 back) is
    // green, so Lint is NOT named.
    const v = recordedVerdict(5);
    if (v.ok) throw new Error('recorded: 19805d8956 should be refused (the 07:25 hourly CI run failed)');
    if (v.refusals.length !== 1 || !v.refusals[0].startsWith('CI:') || !v.refusals[0].includes('38217670691')) {
      throw new Error(`recorded: the refusal must name CI and run 38217670691 alone, got ${v.refusals.join(' | ')}`);
    }
  });
  await check(() => {
    // Runs on commits that landed AFTER the release commit (48cca4ae00 and
    // 6a40a09ed9 in the recording) tested another tree.
    const onLater = recorded.runs['ci.yml'].filter((r) => !recorded.firstParent.includes(r.head_sha));
    if (onLater.length === 0) throw new Error('recorded: the fixture lost its runs on later commits, so this case tests nothing');
    for (let i = 0; i < 10; i += 1) {
      const chosen = selectFullBatteryRun({ history: recorded.firstParent.slice(i), runs: recorded.runs['ci.yml'], workflowFile: 'ci.yml' });
      if (chosen && onLater.includes(chosen.run)) throw new Error(`recorded: a run after the release commit was chosen (${chosen.run.id})`);
    }
  });
  await check(() => {
    // A release commit outside the recorded window: nothing to place, refused.
    const v = releaseGateVerdict({ history: ['f'.repeat(40)], runsByWorkflow: recorded.runs, workflows: recordedWorkflows });
    if (v.ok || v.refusals.length !== 2) throw new Error(`recorded: an unplaced commit should refuse for both recorded workflows, got ${JSON.stringify(v)}`);
  });

  battery('release gate: the selection rule on synthetic runs');
  const sha = (n) => String(n).repeat(40).slice(0, 40);
  const H = [sha(1), sha(2), sha(3), sha(4)];
  const run = (id, headIndex, conclusion, extra = {}) => ({
    id,
    path: '.github/workflows/ci.yml',
    event: 'schedule',
    status: 'completed',
    conclusion,
    head_sha: H[headIndex],
    head_branch: 'main',
    run_started_at: `2026-10-12T0${id % 10}:00:00Z`,
    run_attempt: 1,
    // Rule 2: a cancelled run here is one that somebody cancelled, unless a case says otherwise.
    ...(conclusion === 'cancelled' && { overLimit: [] }),
    ...extra,
  });
  const pick = (runs) => selectFullBatteryRun({ history: H, runs, workflowFile: 'ci.yml' })?.run.id ?? null;
  const both = (ciRuns, lintRuns) =>
    releaseGateVerdict({
      history: H,
      runsByWorkflow: {
        'ci.yml': ciRuns,
        'lint.yml': lintRuns.map((r) => ({ ...r, path: '.github/workflows/lint.yml' })),
      },
    });
  await check(() => {
    if (pick([run(1, 0, 'cancelled'), run(2, 1, 'cancelled')]) !== null) throw new Error('synthetic: cancelled-only was given a verdict');
  });
  await check(() => {
    if (!both([run(1, 0, 'cancelled')], [run(2, 0, 'success')]).refusals.some((r) => r.startsWith('CI: no completed'))) {
      throw new Error('synthetic: no verdict-bearing CI run must refuse, naming CI');
    }
  });
  await check(() => {
    // A nearer red beats an older green, whatever the clock says.
    if (pick([run(9, 2, 'success'), run(1, 1, 'failure')]) !== 1) throw new Error('synthetic: an older green outvoted a nearer red');
  });
  await check(() => {
    // On one commit, the newer run decides: a re-run that went green counts...
    if (pick([run(1, 1, 'failure'), run(2, 1, 'success')]) !== 2) throw new Error('synthetic: a newer green re-run on the same commit was ignored');
  });
  await check(() => {
    // ...and so does a newer red after an older green.
    if (pick([run(1, 1, 'success'), run(2, 1, 'failure')]) !== 2) throw new Error('synthetic: an older green outvoted a newer red on one commit');
  });
  await check(() => {
    // Equal start times fall back to the higher run id, never to input order.
    const a = run(3, 1, 'failure', { run_started_at: 'T' });
    const b = run(4, 1, 'success', { run_started_at: 'T' });
    if (pick([b, a]) !== 4 || pick([a, b]) !== 4) throw new Error('synthetic: the tie-break depends on input order');
  });
  for (const event of ['pull_request', 'merge_group', 'workflow_dispatch']) {
    await check(() => {
      if (pick([run(1, 0, 'failure', { event }), run(2, 2, 'success')]) !== 2) throw new Error(`synthetic: a ${event} run was read as full battery`);
    });
  }
  await check(() => {
    if (pick([run(1, 0, 'failure', { head_branch: 'feature' }), run(2, 2, 'success')]) !== 2) throw new Error('synthetic: a non-main run was read');
  });
  await check(() => {
    if (pick([run(1, 0, 'failure', { status: 'in_progress', conclusion: null }), run(2, 2, 'success')]) !== 2) {
      throw new Error('synthetic: an unfinished run was read');
    }
  });
  // RULE 5, A SECOND OR LATER TRY (#47244), on a scheduled and on a push run. Under
  // way it refuses over an older green, whatever conclusion the record still
  // carries; cancelled, the newest attempt that answered decides.
  const again = (conclusion, extra = {}) => run(1, 1, conclusion, { status: 'in_progress', run_attempt: 2, ...extra });
  const RED_BEFORE = { attempt: 1, conclusion: 'failure', startedAt: '2026-10-12T01:00:00Z' };
  const GREEN_BEFORE = { ...RED_BEFORE, conclusion: 'success' };
  const withEarlier = (ciRuns, earlier, extra = {}) =>
    releaseGateVerdict({
      history: H,
      runsByWorkflow: { 'ci.yml': ciRuns, 'lint.yml': [run(3, 0, 'success', { path: '.github/workflows/lint.yml' })] },
      borrowRecords: new Map([['1/earlier', earlier], [1, { record: 'full' }]].filter(([, record]) => record)),
      ...extra,
    });
  const OLDER_GREEN = run(2, 2, 'success');
  for (const status of ['queued', 'in_progress', 'waiting', 'requested', 'pending']) {
    await check(() => {
      for (const event of FULL_BATTERY_EVENTS) for (const conclusion of [null, 'failure', 'success']) {
        const v = withEarlier([again(conclusion, { status, event }), OLDER_GREEN], RED_BEFORE);
        const want = `CI: the gate waits for run 1 (${event}, attempt 2) on ${H[1].slice(0, 10)}, 1 first-parent commit(s) before the release commit. Attempt 1 was red (\`failure\`), and its jobs are running again.`;
        if (v.ok || v.refusals.length !== 1 || !v.refusals[0].startsWith(want)) throw new Error(`second try: a ${status} ${event} run with conclusion ${conclusion} did not refuse over the older green (${v.refusals.join(' | ')})`);
        if (v.chosen.some((row) => row.file === 'ci.yml')) throw new Error('second try: a run with no answer is recorded as the deciding one');
      }
    });
  }
  await check(() => {
    // What the refusal says of the earlier tries is what was read, and no more.
    for (const [earlier, want] of [
      [{ attempt: null }, 'Every attempt before it was cancelled, which is no answer, and'],
      [GREEN_BEFORE, 'Attempt 1 was green, and'],
      [{ error: 'HTTP 404' }, 'could not be read (HTTP 404), and'],
    ]) {
      const v = withEarlier([again(null), OLDER_GREEN], earlier);
      if (v.ok || v.pending.length !== 0 || !v.refusals[0].includes(want)) throw new Error(`second try: ${JSON.stringify(earlier)} is told as: ${v.refusals.join(' | ')}`);
    }
  });
  await check(() => {
    // Cancelled on its second or a later try: the newest attempt that answered decides.
    for (const event of FULL_BATTERY_EVENTS) for (const n of [2, 3]) {
      const stopped = again('cancelled', { status: 'completed', run_attempt: n, event });
      const red = withEarlier([stopped, OLDER_GREEN], RED_BEFORE);
      if (red.ok || !red.refusals[0].includes('concluded failure') || !red.refusals[0].endsWith(`; its attempt ${n} was cancelled`) || red.chosen[0].attempt !== 1) {
        throw new Error(`second try: the red before a cancelled ${event} attempt ${n} was lost (${red.refusals.join(' | ')})`);
      }
      const green = withEarlier([stopped, run(2, 2, 'failure')], { ...GREEN_BEFORE, attempt: n - 1 });
      if (!green.ok || green.chosen[0].runId !== 1 || green.chosen[0].attempt !== n - 1 || green.chosen[0].conclusion !== 'success') {
        throw new Error(`second try: the green before a cancelled ${event} attempt ${n} does not stand (${green.refusals.join(' | ')})`);
      }
      for (const [earlier, want] of [
        [{ attempt: null }, 'which is no answer. Start that run again, and release again when it has ended'],
        [{ error: 'HTTP 404' }, 'could not be read (HTTP 404). Release again, and start that run again if the read fails a second time'],
      ]) {
        const none = withEarlier([stopped, OLDER_GREEN], earlier);
        if (none.ok || none.pending.length !== 0 || !none.refusals[0].includes(want)) throw new Error(`second try: a cancelled attempt ${n} with ${JSON.stringify(earlier)}: ${none.refusals.join(' | ')}`);
      }
    }
  });
  // Two runs of one commit, one of them tried again at 05:00 and cancelled: the
  // attempt that answered is placed by its own start, so the newer answer decides.
  const triedAgainAtFive = (event, headIndex) => run(1, headIndex, 'cancelled', { event, run_attempt: 2, run_started_at: '2026-10-12T05:00:00Z' });
  await check(() => {
    const redAfterGreen = withEarlier([triedAgainAtFive('push', 1), run(4, 1, 'failure'), OLDER_GREEN], GREEN_BEFORE);
    if (redAfterGreen.ok || redAfterGreen.chosen[0].runId !== 4 || !redAfterGreen.refusals[0].includes('concluded failure')) {
      throw new Error(`second try: a cancelled later try of an older green outvoted a newer red (${JSON.stringify(redAfterGreen.chosen[0])})`);
    }
    const greenAfterRed = withEarlier([triedAgainAtFive('schedule', 1), run(4, 1, 'success')], RED_BEFORE);
    if (!greenAfterRed.ok || greenAfterRed.chosen[0].runId !== 4) throw new Error(`second try: a cancelled later try of an older red outvoted a newer green (${greenAfterRed.refusals.join(' | ')})`);
    // The other way round in time, the attempt that answered is the newer one.
    const newest = withEarlier([triedAgainAtFive('schedule', 1), run(4, 1, 'success')], { ...RED_BEFORE, startedAt: '2026-10-12T04:30:00Z' });
    if (newest.ok || newest.chosen[0].runId !== 1) throw new Error('second try: the newer red before a cancelled later try was lost');
  });
  await check(() => {
    // Nothing defaults an unread attempt: it is asked for, by run and by attempt, and refused.
    for (const extra of [{}, { status: 'completed' }]) {
      const v = withEarlier([again('cancelled', extra), OLDER_GREEN], undefined);
      const [asked] = v.pending;
      if (v.ok || v.pending.length !== 1 || asked.key !== '1/earlier' || asked.runId !== 1 || asked.before !== 2) throw new Error(`second try: an unread earlier attempt must be pending and refused: ${JSON.stringify(v)}`);
    }
  });
  await check(() => {
    // Only a NEARER one decides, and never a first try, which is passed over as before.
    for (const [label, runs, decides] of [
      ['a second try behind the answer', [run(2, 0, 'success'), again(null)], 2],
      ['a newer green of the same commit', [again(null), run(5, 1, 'success')], 5],
      ['a first try under way', [again(null, { run_attempt: 1 }), OLDER_GREEN], 2],
      ['a first try of a push under way', [again(null, { run_attempt: 1, event: 'push' }), OLDER_GREEN], 2],
      ['a first try that was cancelled', [run(1, 1, 'cancelled'), OLDER_GREEN], 2],
      ['a run with no attempt number', [again(null, { run_attempt: undefined }), OLDER_GREEN], 2],
    ]) {
      const v = withEarlier(runs, RED_BEFORE);
      if (!v.ok || v.chosen[0].runId !== decides) throw new Error(`second try: ${label} changed the verdict (${v.refusals.join(' | ')})`);
    }
  });
  // RULE 2, a cancelled run, scheduled or pushed: asked for, and an answer when a job of
  // it was cut off at its own time limit.
  const CUT_OFF = [{ id: 7, name: 'Test UI (2/16)', detail: 'The job has exceeded the maximum execution time of 30m0s' }];
  const cancelledFirst = (record, extra = {}, others = [OLDER_GREEN]) => {
    const runs = [run(1, 1, 'cancelled', { overLimit: undefined, ...extra }), ...others];
    return withEarlier(runs, undefined, { borrowRecords: new Map([['1/cancelled', record]].filter(([, r]) => r)) });
  };
  for (const event of FULL_BATTERY_EVENTS) await check(() => {
    const asked = cancelledFirst(undefined, { event });
    if (asked.ok || asked.pending.length !== 1 || asked.pending[0].key !== '1/cancelled' || asked.pending[0].run?.id !== 1 || !asked.refusals[0].includes('not read yet')) throw new Error(`cut off: a cancelled ${event} run must be asked for and refused: ${JSON.stringify(asked)}`);
    // `pending` is empty: what a cut-off push run borrowed is not asked, for it refuses either way.
    const cut = cancelledFirst({ overLimit: CUT_OFF }, { event });
    const want = `CI: the newest full-battery run at or before the release commit was cut off: the job \`Test UI (2/16)\` reached its own time limit, so what it checks has no result -- run 1 (${event}, attempt 1) on ${H[1].slice(0, 10)}`;
    if (cut.ok || cut.pending.length !== 0 || cut.refusals.length !== 1 || !cut.refusals[0].startsWith(want)) throw new Error(`cut off: the older green carried the release: ${cut.refusals.join(' | ')}`);
    const two = cancelledFirst({ overLimit: [...CUT_OFF, ...CUT_OFF] }, { event });
    if (!two.refusals[0]?.includes('cut off: 2 jobs reached their own time limit (the first is `Test UI (2/16)`)')) throw new Error(`cut off: two jobs are told as ${two.refusals.join(' | ')}`);
    const unread = cancelledFirst({ error: 'HTTP 403' }, { event });
    if (unread.ok || unread.pending.length !== 0 || !unread.refusals[0].includes('the deciding run was cancelled, and nothing on record says whether a time limit or a person ended it (HTTP 403)')) throw new Error(`cut off: an unread reason must refuse and say so: ${unread.refusals.join(' | ')}`);
  });
  await check(() => {
    for (const [label, v, decides] of [
      ['a run that a person stopped', cancelledFirst({ overLimit: [] }), 2],
      ['a push run that a newer one replaced', cancelledFirst({ overLimit: [] }, { event: 'push' }), 2],
      ['a cut-off run behind the answer', cancelledFirst(undefined, {}, [run(5, 0, 'success')]), 5],
      ['a newer green of the same commit', cancelledFirst(undefined, {}, [run(5, 1, 'success')]), 5],
    ]) {
      if (!v.ok || v.pending.length !== 0 || v.chosen[0].runId !== decides) throw new Error(`cut off: ${label} changed the verdict (${v.refusals.join(' | ')})`);
    }
  });
  await check(() => {
    const ended = (conclusion) => both([run(1, 0, conclusion, { run_attempt: 2 }), run(2, 2, conclusion === 'success' ? 'failure' : 'success')], [run(3, 0, 'success')]);
    if (!ended('success').ok || ended('success').chosen[0].attempt !== 2) throw new Error('second try: a pass on attempt 2 does not carry a release');
    if (ended('failure').ok) throw new Error('second try: a red attempt 2 passed');
  });
  await check(() => {
    // Not `cancelled`, not `success`: a verdict, and a refusing one.
    if (both([run(1, 0, 'startup_failure')], [run(2, 0, 'success')]).ok) throw new Error('synthetic: startup_failure passed');
  });
  await check(() => {
    if (pick([run(1, 0, 'failure', { path: '.github/workflows/lint.yml' }), run(2, 2, 'success')]) !== 2) {
      throw new Error("synthetic: another workflow's run was read as this one's");
    }
  });
  await check(() => {
    // Both must be green: either one red refuses, and only the red one is named.
    const v = both([run(1, 0, 'success')], [run(2, 0, 'failure')]);
    if (v.ok || v.refusals.length !== 1 || !v.refusals[0].startsWith('Lint & Type Check:')) {
      throw new Error(`synthetic: a red Lint run did not refuse alone (${v.refusals.join(' | ')})`);
    }
    if (releaseGateExit(v) !== EXIT_FINDINGS || releaseGateExit(both([run(1, 0, 'success')], [run(2, 0, 'success')])) !== 0) {
      throw new Error('synthetic: the verdict did not map to exit 1 / exit 0');
    }
  });
  await check(() => {
    if (releaseGateVerdict({ history: [], runsByWorkflow: {} }).ok) throw new Error('synthetic: an empty history passed');
  });
  await check(() => {
    // The other direction: a red CI refuses alone, with Lint green.
    const v = both([run(1, 0, 'failure')], [run(2, 0, 'success')]);
    if (v.ok || v.refusals.length !== 1 || !v.refusals[0].startsWith('CI:') || !v.refusals[0].includes('failure')) {
      throw new Error(`synthetic: a red CI run did not refuse alone (${v.refusals.join(' | ')})`);
    }
  });
  await check(() => {
    // ...and no Lint & Type Check run at all refuses too: an unread gate is not a green one.
    const v = both([run(1, 0, 'success')], []);
    if (v.ok || v.refusals.length !== 1 || !v.refusals[0].startsWith('Lint & Type Check: no completed')) {
      throw new Error(`synthetic: a missing Lint & Type Check run did not refuse naming it (${v.refusals.join(' | ')})`);
    }
  });
  await check(() => {
    // ...while a `workflow_dispatch` run of it is not a full-battery run (same rule as CI's).
    const v = both([run(1, 0, 'success')], [run(3, 0, 'failure', { event: 'workflow_dispatch' }), run(4, 1, 'success')]);
    if (!v.ok) throw new Error(`synthetic: a dispatch run of Lint & Type Check was read as full battery (${v.refusals.join(' | ')})`);
  });

  battery('release gate: the read path retries a transient answer, inside one budget per run');
  // The four pins the card names, driven through `runReleaseGate` -- the
  // refusal text and the exit included -- with no network and no wall-clock
  // backoff: `fetchImpl` is a stub over the four listings (two workflows x two
  // events) and `sleep` records the backoff it was asked for.
  const RETRY = BOARD_READ_RETRY;
  const listingUrl = (file, event, page = 1) =>
    `https://api.github.com/repos/o/r/actions/workflows/${file}/runs?branch=main&event=${event}&per_page=100&page=${page}`;
  // The shape node 22's fetch throws a connection failure in: a TypeError whose
  // cause carries the code.
  const connectionFailure = (code) => new TypeError('fetch failed', { cause: Object.assign(new Error(`read ${code}`), { code }) });
  // One full-battery run per workflow on the release commit, in its `schedule`
  // listing; every `push` listing is empty.
  const greenListing = (file, event, conclusion = 'success') =>
    event !== 'schedule'
      ? []
      : [{
          id: 4100 + RELEASE_GATE_WORKFLOWS.findIndex((w) => w.file === file),
          path: `.github/workflows/${file}`,
          event,
          status: 'completed',
          conclusion,
          head_sha: H[0],
          head_branch: 'main',
          run_started_at: '2026-10-19T08:00:00Z',
          run_attempt: 1,
        }];
  // `reply({ file, event, page, n })` answers the n-th request (1-based) for
  // one listing page; returning null answers the default listing.
  const readPathGate = async (reply = () => null, { conclusion = 'success' } = {}) => {
    const calls = [];
    const slept = [];
    const perUrl = new Map();
    const fetchImpl = async (url) => {
      const earlier = /\/actions\/runs\/(\d+)\/attempts\/(\d+)$/.exec(url);
      const listed = /\/actions\/workflows\/([^/]+)\/runs\?branch=main&event=([a-z_]+)&per_page=100&page=(\d+)$/.exec(url);
      const why = /\/(?:actions\/runs\/(\d+)\/attempts\/(\d+)\/(jobs)|check-runs\/(\d+)\/(annotations))\?per_page=100(?:&page=1)?$/.exec(url);
      const m = earlier ? [url, `run ${earlier[1]}`, 'attempt', earlier[2]] : why ? [url, `run ${why[1] ?? why[4]}`, why[3] ?? why[5], why[2] ?? 1] : listed;
      if (!m) throw new Error(`stub transport: unexpected URL ${url}`);
      const n = (perUrl.get(url) ?? 0) + 1;
      perUrl.set(url, n);
      calls.push(url);
      const [, file, event, page] = m;
      // Unless a case says otherwise, a cancelled run was stopped by a person.
      const usual = { jobs: { jobs: [{ id: 900, name: 'Test Core (1/2)', conclusion: 'cancelled' }] }, annotations: [{ message: 'The run was canceled by @octocat.' }] }[event];
      const r = reply({ file, event, page: Number(page), n }) ?? { body: usual ?? { workflow_runs: greenListing(file, event, conclusion) } };
      if (r.throws) throw r.throws;
      const status = r.status ?? 200;
      return {
        ok: status >= 200 && status < 300,
        status,
        headers: { get: () => null },
        json: async () => {
          if (r.bodyThrows) throw r.bodyThrows;
          return r.body;
        },
      };
    };
    const result = await runReleaseGate({
      releaseCommit: H[0],
      repo: 'o/r',
      token: 't',
      readHistory: () => H,
      fetchImpl,
      sleep: async (ms) => {
        slept.push(ms);
      },
    });
    return { ...result, calls, slept, said: result.lines.join(' | ') };
  };
  const onLint = ({ file, event }) => file === 'lint.yml' && event === 'schedule';
  const NOT_MEASURED = '::error::release gate NOT MEASURED -- ';
  const REFUSING = '. Refusing: an unread full battery is not a green one.';

  // PIN 1 -- a 502 then a 200 is MEASURED, and the verdict is computed.
  await check(async () => {
    // ⭐ The measured case (release run 39230668843): one 502 on lint.yml's
    // `schedule` listing, then a 200.
    const g = await readPathGate((at) => (onLint(at) && at.n === 1 ? { status: 502 } : null));
    if (g.exit !== 0 || !g.lines.at(-1)?.startsWith('scheduled-full-run --release-gate: PASS') || g.verdict?.lines.length !== RELEASE_GATE_WORKFLOWS.length) {
      throw new Error(`read path: a 502 then a 200 must be measured and pass, got exit ${g.exit}: ${g.said}`);
    }
    if (g.calls.length !== 5 || g.calls.filter((u) => u === listingUrl('lint.yml', 'schedule')).length !== 2 || g.slept.join() !== '500') {
      throw new Error(`read path: expected one retry after one 500 ms backoff, got ${g.calls.length} requests, slept ${g.slept.join(',') || 'never'}`);
    }
  });
  await check(async () => {
    // ...and the verdict is COMPUTED, not assumed: behind the same blip a red
    // battery refuses as a verdict (exit 1), never as NOT MEASURED.
    const g = await readPathGate((at) => (onLint(at) && at.n === 1 ? { status: 502 } : null), { conclusion: 'failure' });
    if (g.exit !== EXIT_FINDINGS || g.verdict?.refusals.length !== RELEASE_GATE_WORKFLOWS.length || g.said.includes('NOT MEASURED')) {
      throw new Error(`read path: a red battery behind a blip must refuse as a verdict, got exit ${g.exit}: ${g.said}`);
    }
  });
  await check(async () => {
    // A connection reset is the same blip, and so is a socket the peer closes
    // while the BODY streams: the unit retried is the request and its body.
    const reset = await readPathGate((at) => (at.file === 'ci.yml' && at.event === 'push' && at.n === 1 ? { throws: connectionFailure('ECONNRESET') } : null));
    const cut = await readPathGate((at) =>
      onLint(at) && at.n === 1 ? { body: { workflow_runs: [] }, bodyThrows: connectionFailure('UND_ERR_SOCKET') } : null
    );
    for (const [label, g] of [['a connection reset', reset], ['a socket closed mid-body', cut]]) {
      if (g.exit !== 0 || g.calls.length !== 5 || g.slept.join() !== '500') {
        throw new Error(`read path: ${label}, then a 200, must be measured and pass, got exit ${g.exit} after ${g.calls.length} requests: ${g.said}`);
      }
    }
  });
  await check(async () => {
    // Every PAGE goes through the same read: a full first page of 100, then a
    // 503 on page 2, then the page that carries the verdict.
    const filler = Array.from({ length: 100 }, (_, i) => ({ ...greenListing('ci.yml', 'schedule')[0], id: 5000 + i, head_sha: 'f'.repeat(40) }));
    const g = await readPathGate((at) => {
      if (at.file !== 'ci.yml' || at.event !== 'schedule') return null;
      if (at.page === 1) return { body: { workflow_runs: filler } };
      return at.n === 1 ? { status: 503 } : null;
    });
    if (g.exit !== 0 || g.calls.filter((u) => u === listingUrl('ci.yml', 'schedule', 2)).length !== 2 || g.calls.length !== 6) {
      throw new Error(`read path: a transient 503 on page 2 must be retried and measured, got exit ${g.exit} after ${g.calls.length} requests: ${g.said}`);
    }
  });

  // PIN 2 -- three 5xx answers refuse NOT MEASURED, naming the attempts.
  await check(async () => {
    const g = await readPathGate((at) => (onLint(at) ? { status: 503 } : null));
    const want = `${NOT_MEASURED}GET ${listingUrl('lint.yml', 'schedule')} -> HTTP 503 after ${RETRY.attemptsPerRead} attempts (`;
    if (g.exit !== EXIT_PREREQUISITE_NOT_MET || g.verdict !== null || g.lines.length !== 1 || !g.lines[0].startsWith(want) || !g.lines[0].endsWith(REFUSING)) {
      throw new Error(`read path: three 503s must refuse NOT MEASURED naming ${RETRY.attemptsPerRead} attempts, got exit ${g.exit}: ${g.said}`);
    }
    if (g.calls.filter((u) => u === listingUrl('lint.yml', 'schedule')).length !== RETRY.attemptsPerRead || g.slept.join() !== RETRY.backoffMs.join()) {
      throw new Error(`read path: the ladder is ${RETRY.attemptsPerRead} attempts and ${RETRY.backoffMs.join(' + ')} ms, got slept ${g.slept.join(',') || 'never'}`);
    }
    if (/#\d/.test(g.lines[0])) throw new Error('read path: the refusal is runtime prose and carries no tracker number');
  });
  await check(async () => {
    // Persistent resets: the same ladder, and the refusal names the code.
    const g = await readPathGate((at) => (onLint(at) ? { throws: connectionFailure('ECONNRESET') } : null));
    if (g.exit !== EXIT_PREREQUISITE_NOT_MET || !g.lines[0]?.startsWith(`${NOT_MEASURED}GET ${listingUrl('lint.yml', 'schedule')} -> ECONNRESET after 3 attempts`)) {
      throw new Error(`read path: persistent resets must refuse NOT MEASURED naming the code and the attempts, got exit ${g.exit}: ${g.said}`);
    }
  });
  await check(async () => {
    // ⛔ An unread battery is never a green one: a persistent transient answer
    // on ANY of the four listings refuses NOT MEASURED, exit 3.
    const persistent = [
      ['HTTP 500', { status: 500 }],
      ['HTTP 502', { status: 502 }],
      ['HTTP 503', { status: 503 }],
      ['HTTP 504', { status: 504 }],
      ['ECONNRESET', { throws: connectionFailure('ECONNRESET') }],
      ['UND_ERR_SOCKET', { throws: connectionFailure('UND_ERR_SOCKET') }],
    ];
    const passed = [];
    for (const [label, reply] of persistent) {
      for (const { file } of RELEASE_GATE_WORKFLOWS) {
        for (const event of FULL_BATTERY_EVENTS) {
          const g = await readPathGate((at) => (at.file === file && at.event === event ? reply : null));
          if (g.exit !== EXIT_PREREQUISITE_NOT_MET || !g.lines[0]?.startsWith(NOT_MEASURED)) passed.push(`${label} on ${file}/${event} (exit ${g.exit})`);
        }
      }
    }
    if (passed.length > 0) throw new Error(`read path: an unread listing was not refused NOT MEASURED: ${passed.join(', ')}`);
  });

  // PIN 3 -- a 404 refuses at once: one fetch, no sleep. So does every other
  // answer that is not transient.
  await check(async () => {
    const g = await readPathGate((at) => (at.file === 'ci.yml' && at.event === 'schedule' ? { status: 404, body: { message: 'Not Found' } } : null));
    if (g.exit !== EXIT_PREREQUISITE_NOT_MET || g.calls.length !== 1 || g.slept.length !== 0 || !g.lines[0]?.includes(' -> HTTP 404 after 1 attempt (not retried')) {
      throw new Error(`read path: a 404 must refuse at once, with one request and no backoff, got exit ${g.exit} after ${g.calls.length} request(s), slept ${g.slept.join(',') || 'never'}: ${g.said}`);
    }
  });
  for (const status of [401, 403, 422, 429]) {
    await check(async () => {
      const g = await readPathGate((at) => (onLint(at) ? { status } : null));
      if (g.exit !== EXIT_PREREQUISITE_NOT_MET || g.calls.length !== 3 || g.slept.length !== 0 || !g.lines[0]?.includes(`-> HTTP ${status} after 1 attempt (not retried`)) {
        throw new Error(`read path: a ${status} is an answer, not a blip, got exit ${g.exit} after ${g.calls.length} request(s), slept ${g.slept.join(',') || 'never'}: ${g.said}`);
      }
    });
  }
  await check(async () => {
    // An OK body with no `workflow_runs` array is an answer about the
    // endpoint: final at once, never retried.
    const g = await readPathGate((at) => (onLint(at) ? { body: { message: 'moved' } } : null));
    if (g.exit !== EXIT_PREREQUISITE_NOT_MET || g.calls.length !== 3 || g.slept.length !== 0 || !g.lines[0]?.includes('answered no workflow_runs array')) {
      throw new Error(`read path: an OK body without workflow_runs must refuse at once, got exit ${g.exit} after ${g.calls.length} request(s): ${g.said}`);
    }
  });
  await check(async () => {
    // Every other error is final at once too: a refused connection, a failed
    // lookup, and a body that is not JSON.
    const finals = [
      ['ECONNREFUSED', { throws: connectionFailure('ECONNREFUSED') }],
      ['ENOTFOUND', { throws: connectionFailure('ENOTFOUND') }],
      ['a body that is not JSON', { body: null, bodyThrows: new SyntaxError('Unexpected token < in JSON') }],
    ];
    for (const [label, reply] of finals) {
      const g = await readPathGate((at) => (onLint(at) ? reply : null));
      if (g.exit !== EXIT_PREREQUISITE_NOT_MET || g.calls.length !== 3 || g.slept.length !== 0) {
        throw new Error(`read path: ${label} must refuse at once, got exit ${g.exit} after ${g.calls.length} request(s), slept ${g.slept.join(',') || 'never'}`);
      }
    }
  });

  // RULE 5 through the live read: the listing brings the run on its later try, and
  // the attempts before it are read, newest first, until one that answered.
  await check(async () => {
    const newest = (status, conclusion, n = 2) => ({ ...greenListing('ci.yml', 'schedule')[0], status, conclusion, run_attempt: n });
    const older = { ...greenListing('ci.yml', 'schedule')[0], id: 4000, head_sha: H[2] };
    const gate = (latest, attempts, why = {}) => readPathGate((at) => {
      if (at.event === 'attempt') return at.file === `run ${latest.id}` && attempts[at.page - 1] ? attempts[at.page - 1] : { status: 500 };
      if (at.event === 'jobs' || at.event === 'annotations') return why[at.event]?.(at) ?? null;
      return at.file === 'ci.yml' ? { body: { workflow_runs: at.event === latest.event ? [latest, older] : [] } } : null;
    });
    const ended = (conclusion, startedAt = '2026-10-19T07:00:00Z') => ({ body: { conclusion, run_started_at: startedAt } });
    const LIMIT = 'The job has exceeded the maximum execution time of 30m0s';
    const limit = { annotations: () => ({ body: [{ message: LIMIT }, { message: 'The operation was canceled.' }] }) };
    // Attempt 1's one cancelled job is over its limit, and every later attempt's was stopped.
    const firstCut = {
      jobs: (at) => ({ body: { jobs: [{ id: 900 + at.page, name: `Test Core (${at.page}/2)`, conclusion: 'cancelled' }] } }),
      annotations: (at) => (at.file === 'run 901' ? limit.annotations() : null),
    };
    const CUT = 'was cut off: the job `Test Core (1/2)` reached its own time limit, so what it checks has no result -- run 4100';
    const first = newest('completed', 'cancelled', 1);
    const second = newest('completed', 'cancelled');
    const pushed = (latest) => ({ ...latest, event: 'push' });
    const noJob = { jobs: () => ({ body: { jobs: [] } }) };
    for (const [label, latest, attempts, exit, requests, want, why] of [
      ['under way after a red', newest('in_progress', null), [ended('failure')], EXIT_FINDINGS, 5, 'release refused -- CI: the gate waits for run 4100'],
      ['under way, first try unread', newest('in_progress', null), [{ status: 404 }], EXIT_FINDINGS, 5, 'could not be read'],
      ['under way after a cut-off', newest('in_progress', null), [ended('cancelled')], EXIT_FINDINGS, 7, 'Attempt 1 was cut off at a time limit, and its jobs are running again', limit],
      ['cancelled after a red', second, [ended('failure')], EXIT_FINDINGS, 7, 'concluded failure'],
      ['cancelled twice after a red', newest('completed', 'cancelled', 3), [ended('failure'), ended('cancelled')], EXIT_FINDINGS, 10, 'its attempt 3 was cancelled'],
      ['cancelled after a green', second, [ended('success')], 0, 7, 'CI: success -- run 4100 (schedule, attempt 1)'],
      ['cancelled every time', second, [ended('cancelled')], EXIT_FINDINGS, 9, 'which is no answer'],
      ['cancelled, first try unread', second, [{ status: 404 }], EXIT_FINDINGS, 7, 'could not be read'],
      ['cancelled, first try with no conclusion', second, [ended(null)], EXIT_FINDINGS, 7, 'answered no conclusion'],
      ['cancelled, first try with no start time', second, [ended('success', null)], EXIT_FINDINGS, 7, 'answered no start time'],
      // RULE 2, one kind of `cancelled` is an answer. The older run behind it is green.
      ['stopped by a person', first, [], 0, 6, 'CI: success -- run 4000'],
      ['cut off at a job\'s limit', first, [], EXIT_FINDINGS, 6, CUT, limit],
      ['cut off on the second try, after a green', second, [ended('success')], EXIT_FINDINGS, 6, CUT, limit],
      ['cancelled after a cut-off', second, [ended('cancelled')], EXIT_FINDINGS, 9, `${CUT} (schedule, attempt 1)`, firstCut],
      ['cancelled, its jobs unread', first, [], EXIT_FINDINGS, 5, 'nothing on record says whether a time limit or a person ended it (GET https://api.github.com/repos/o/r/actions/runs/4100/attempts/1/jobs?per_page=100&page=1 -> HTTP 404', { jobs: () => ({ status: 404 }) }],
      ['cancelled, the reason of a job unread', first, [], EXIT_FINDINGS, 6, 'check-runs/900/annotations?per_page=100 -> HTTP 403', { annotations: () => ({ status: 403 }) }],
      ['cancelled, an answer with no list', first, [], EXIT_FINDINGS, 5, 'answered no list', { jobs: () => ({ body: {} }) }],
      ['cancelled, and no job says why', first, [], EXIT_FINDINGS, 6, 'was cancelled and no job says why', { annotations: () => ({ body: [] }) }],
      ['cancelled every time, the first for no stated reason', second, [ended('cancelled')], EXIT_FINDINGS, 9, 'run 4100 was cancelled and no job says why', { ...firstCut, annotations: (at) => (at.file === 'run 901' ? { body: [] } : null) }],
      // ...and the same answers on a push run.
      ['a push cut off', pushed(first), [], EXIT_FINDINGS, 6, `${CUT} (push, attempt 1)`, limit],
      ['a push stopped by a person', pushed(first), [], 0, 6, 'CI: success -- run 4000'],
      ['a push cancelled after a cut-off', pushed(second), [ended('cancelled')], EXIT_FINDINGS, 9, `${CUT} (push, attempt 1)`, firstCut],
      ['a push cancelled, its jobs unread', pushed(first), [], EXIT_FINDINGS, 5, 'nothing on record says whether a time limit or a person ended it (GET', { jobs: () => ({ status: 404 }) }],
      ['a push cancelled, and no job says why', pushed(first), [], EXIT_FINDINGS, 6, 'was cancelled and no job says why', { annotations: () => ({ body: [] }) }],
      // A push that was replaced while it waited has no job. No other event has that reason.
      ['a push replaced while it waited', pushed(first), [], 0, 5, 'CI: success -- run 4000', noJob],
      ['a push with no job on either try', pushed(second), [ended('cancelled')], EXIT_FINDINGS, 7, 'which is no answer', noJob],
      ['a scheduled run with no job', first, [], EXIT_FINDINGS, 5, 'The run lists no cancelled job', noJob],
    ]) {
      const g = await gate(latest, attempts, why);
      if (g.exit !== exit || g.calls.length !== requests || !g.said.includes(want)) throw new Error(`read path: ${label}: exit ${g.exit} after ${g.calls.length} requests: ${g.said}`);
    }
  });
  await check(async () => {
    // A blip in either read is retried like every other read of the gate.
    for (const event of ['jobs', 'annotations']) {
      const g = await readPathGate((at) => (at.event === event && at.n === 1 ? { status: 502 }
        : at.file === 'ci.yml' && at.event === 'schedule' ? { body: { workflow_runs: [{ ...greenListing('ci.yml', 'schedule')[0], conclusion: 'cancelled' }, { ...greenListing('ci.yml', 'schedule')[0], id: 4000, head_sha: H[2] }] } } : null));
      if (g.exit !== 0 || g.calls.length !== 7 || g.slept.join() !== '500') throw new Error(`read path: a 502 on the ${event} of a cancelled run: exit ${g.exit} after ${g.calls.length} requests: ${g.said}`);
    }
  });

  // PIN 4 -- ONE budget per gate run, shared across every workflow x event x
  // page it reads; never one per `readRuns` call.
  await check(async () => {
    // ⭐ Every listing answers 502 twice, then 200. Four reads want eight
    // retries; the run allows four, which the first two listings spend (two
    // each, inside their three attempts), so the THIRD listing's first 502 is
    // final.
    const g = await readPathGate((at) => (at.n <= 2 ? { status: 502 } : null));
    const want = `-> HTTP 502 after 1 attempt (this run's budget of ${RETRY.retriesPerRun} retries is spent)`;
    if (g.exit !== EXIT_PREREQUISITE_NOT_MET || g.slept.length !== RETRY.retriesPerRun || g.calls.length !== RETRY.retriesPerRun + 3) {
      throw new Error(`read path: a flapping API must spend the run's ${RETRY.retriesPerRun} retries and then refuse, got exit ${g.exit} after ${g.calls.length} requests and ${g.slept.length} backoff(s): ${g.said}`);
    }
    if (!g.lines[0]?.startsWith(`${NOT_MEASURED}GET ${listingUrl('lint.yml', 'schedule')} ${want}`)) {
      throw new Error(`read path: the refusal must name the listing whose 502 met a spent budget, got ${g.said}`);
    }
  });
  await check(async () => {
    // ...and the budget is exactly that, not tighter: four listings that blip
    // once each are still measured.
    const g = await readPathGate((at) => (at.n === 1 ? { status: 502 } : null));
    if (g.exit !== 0 || g.slept.length !== RETRY.retriesPerRun || g.calls.length !== 4 + RETRY.retriesPerRun) {
      throw new Error(`read path: ${RETRY.retriesPerRun} blips in one run must all be retried and measured, got exit ${g.exit} after ${g.calls.length} requests: ${g.said}`);
    }
  });

  battery('release gate: release.yml wiring');
  const releaseYml = readFileSync(fileURLToPath(new URL('../../.github/workflows/release.yml', import.meta.url)), 'utf8');
  await check(() => {
    // Every workflow the release reads exists as a file, so a rename or a
    // deletion cannot leave the gate reading a workflow that no longer runs.
    const missing = RELEASE_GATE_WORKFLOWS.filter(({ file }) => !existsSync(fileURLToPath(new URL(`../../.github/workflows/${file}`, import.meta.url))));
    if (missing.length > 0) throw new Error(`wiring: RELEASE_GATE_WORKFLOWS names ${missing.map((w) => w.file).join(', ')}, which do not exist under .github/workflows/`);
  });
  await check(() => {
    const findings = releaseGateWiring(releaseYml);
    if (findings.length > 0) throw new Error(`wiring: the checked-in release.yml: ${findings.join(' | ')}`);
  });
  await check(() => {
    const cut = releaseYml.replace(/(\n {4}needs: \[release-integrity), full-battery\]/, '$1]');
    if (cut === releaseYml) throw new Error('wiring: the needs: anchor did not match, so this case tests nothing');
    if (!releaseGateWiring(cut).some((f) => f.includes('does not need'))) throw new Error('wiring: publish without the gate in needs: passed');
  });
  await check(() => {
    const cut = releaseYml.replace('node scripts/ci/scheduled-full-run.mjs --release-gate', 'node scripts/ci/scheduled-full-run.mjs --self-test');
    if (cut === releaseYml) throw new Error('wiring: the run anchor did not match, so this case tests nothing');
    if (!releaseGateWiring(cut).some((f) => f.includes('never runs'))) throw new Error('wiring: a gate job that never runs --release-gate passed');
  });
  await check(() => {
    const cut = releaseYml.replace(/(\n {2}publish:[\s\S]*?\n {4}if: >-\n\s*)success\(\) &&/, '$1!cancelled() &&');
    if (cut === releaseYml) throw new Error("wiring: publish's if: anchor did not match, so this case tests nothing");
    if (!releaseGateWiring(cut).some((f) => f.includes('success() &&'))) throw new Error("wiring: publish's if: under !cancelled() passed");
  });
  await check(() => {
    const cut = releaseYml.replace(/(\n {2}full-battery:\n)/, '$1    continue-on-error: true\n');
    if (cut === releaseYml) throw new Error('wiring: the gate job anchor did not match, so this case tests nothing');
    if (!releaseGateWiring(cut).some((f) => f.includes('continue-on-error'))) throw new Error('wiring: a continue-on-error gate passed');
  });

  await check(() => {
    // Both jobs that ask the gate's verdict declare what its reader needs, and no
    // write: without `checks: read` the reason of a cancelled run may be refused.
    for (const [id, mode] of [[RELEASE_GATE_JOB, '--release-gate'], ['snapshot-next-preflight', '--snapshot-commit']]) {
      const block = jobBlocks(releaseYml).get(id)?.join('\n') ?? '';
      const granted = /\n {4}permissions:\n((?: {6}.*\n)+)/.exec(block)?.[1].split('\n').map((line) => line.replace(/#.*/, '').trim()).filter(Boolean);
      if (!block.includes(`scheduled-full-run.mjs ${mode}`) || granted?.join(', ') !== 'actions: read, checks: read, contents: read') {
        throw new Error(`wiring: release.yml job \`${id}\` is granted ${granted?.join(', ')}`);
      }
    }
  });

  battery('release gate: distance zero and the snapshot commit, machine-readable');
  // The `next` snapshot lane's reader (ADR-0125, amendment of 2026-11-05): the
  // distance is a FIELD of the verdict, the gate can require it to be zero, and
  // the selection names the newest commit whose battery is green ON it. Real
  // data first, then the synthetic edges, then the CLI's stdout contract.
  await check(() => {
    // ⭐ On the recording, the stable gate passes release commit 0524c1619b
    // with both deciding runs THREE commits back, so the same commit is
    // refused at distance zero, and the selection walks to 712361b7a8 -- the
    // head both of those scheduled runs tested.
    const whole = releaseGateVerdict({ history: recorded.firstParent, runsByWorkflow: recorded.runs, workflows: recordedWorkflows });
    if (!whole.ok || whole.distanceZero || whole.chosen.map((c) => `${c.runId}@${c.distance}`).join() !== '38222448090@3,38223935346@3') {
      throw new Error(`distance: the recording must pass 0524c1619b at distance 3 in both workflows, got ${JSON.stringify(whole.chosen)}`);
    }
    const strict = releaseGateVerdict({ history: recorded.firstParent, runsByWorkflow: recorded.runs, workflows: recordedWorkflows, requireDistanceZero: true });
    if (strict.ok || strict.refusals.length !== 2 || !strict.refusals.every((r) => r.includes('distance zero is required'))) {
      throw new Error(`distance: 0524c1619b must be refused at distance zero for both workflows, got ${strict.refusals.join(' | ')}`);
    }
    const picked = selectSnapshotCommit({ history: recorded.firstParent, runsByWorkflow: recorded.runs, workflows: recordedWorkflows });
    if (picked?.commit !== '712361b7a8709744ccd8a4fe4f37628a90e9d191' || picked.offset !== 3 || !picked.verdict.distanceZero) {
      throw new Error(`snapshot: expected 712361b7a8 at offset 3, got ${picked?.commit} at ${picked?.offset}`);
    }
  });
  await check(() => {
    // Both green ON the commit: distance zero, and every row says so.
    const v = both([run(1, 0, 'success')], [run(2, 0, 'success')]);
    if (!v.ok || !v.distanceZero || v.chosen.length !== 2 || v.chosen.some((c) => c.distance !== 0 || c.headSha !== H[0])) {
      throw new Error(`distance: two green runs on the commit must read distance zero, got ${JSON.stringify(v.chosen)}`);
    }
  });
  await check(() => {
    // One workflow's verdict an ancestor back: the stable rule passes, the
    // flag is false, and the strict rule refuses naming THAT workflow alone.
    const runs = { 'ci.yml': [run(1, 1, 'success')], 'lint.yml': [{ ...run(2, 0, 'success'), path: '.github/workflows/lint.yml' }] };
    const loose = releaseGateVerdict({ history: H, runsByWorkflow: runs });
    const strict = releaseGateVerdict({ history: H, runsByWorkflow: runs, requireDistanceZero: true });
    if (!loose.ok || loose.distanceZero) throw new Error('distance: an ancestor verdict must pass the stable rule with distanceZero false');
    if (strict.ok || strict.refusals.length !== 1 || !strict.refusals[0].startsWith('CI: distance zero is required')) {
      throw new Error(`distance: the strict rule must refuse CI alone, got ${strict.refusals.join(' | ')}`);
    }
  });
  await check(() => {
    // A workflow with no deciding run is never distance zero, whatever the other says.
    const v = both([run(1, 0, 'success')], []);
    if (v.distanceZero || v.chosen.length !== 1) throw new Error('distance: a missing workflow read as distance zero');
    if (releaseGateVerdict({ history: [], runsByWorkflow: {} }).distanceZero) throw new Error('distance: an empty history read as distance zero');
  });
  await check(() => {
    // The selection passes over a NEWER red commit to the newest green one.
    const runs = {
      'ci.yml': [run(1, 0, 'failure'), run(2, 2, 'success')],
      'lint.yml': [run(3, 0, 'success'), run(4, 2, 'success')].map((r) => ({ ...r, path: '.github/workflows/lint.yml' })),
    };
    const picked = selectSnapshotCommit({ history: H, runsByWorkflow: runs });
    if (picked?.commit !== H[2] || picked.offset !== 2) throw new Error(`snapshot: expected the green commit 2 back, got ${picked?.commit} at ${picked?.offset}`);
  });
  await check(() => {
    // A commit where only ONE workflow ran is not a full-battery commit: the
    // selection needs both ON the same commit.
    const runs = {
      'ci.yml': [run(1, 0, 'success'), run(2, 1, 'success')],
      'lint.yml': [run(3, 1, 'success')].map((r) => ({ ...r, path: '.github/workflows/lint.yml' })),
    };
    const picked = selectSnapshotCommit({ history: H, runsByWorkflow: runs });
    if (picked?.commit !== H[1]) throw new Error(`snapshot: expected the commit both workflows ran on, got ${picked?.commit}`);
  });
  await check(() => {
    // A cancelled run on the head carries no verdict there, so the head is
    // not a distance-zero commit even with a green run one commit back.
    const runs = {
      'ci.yml': [run(1, 0, 'cancelled'), run(2, 1, 'success')],
      'lint.yml': [run(3, 0, 'success'), run(4, 1, 'success')].map((r) => ({ ...r, path: '.github/workflows/lint.yml' })),
    };
    const picked = selectSnapshotCommit({ history: H, runsByWorkflow: runs });
    if (picked?.commit !== H[1]) throw new Error(`snapshot: a cancelled head run was read as a verdict (picked ${picked?.commit})`);
  });
  await check(() => {
    // A second try under way on the head names no commit there and does not stop
    // the walk: the commit behind it is green itself, and the snapshot publishes
    // that commit alone. Once the second try has passed, the head is the commit.
    // After a cancelled second try the attempt before it says whether the head is green.
    const on = (status, conclusion, earlier = RED_BEFORE) => selectSnapshotCommit({
      history: H,
      borrowRecords: new Map([['1/earlier', earlier]]),
      runsByWorkflow: {
        'ci.yml': [run(1, 0, conclusion, { status, run_attempt: 2 }), run(2, 1, 'success')],
        'lint.yml': [run(3, 0, 'success'), run(4, 1, 'success')].map((r) => ({ ...r, path: '.github/workflows/lint.yml' })),
      },
    })?.commit;
    for (const conclusion of [null, 'failure', 'success']) {
      if (on('in_progress', conclusion) !== H[1]) throw new Error(`snapshot: a second try under way (conclusion ${conclusion}) was read as a verdict`);
    }
    if (on('completed', 'success') !== H[0]) throw new Error('snapshot: a pass on the second try was not read');
    if (on('completed', 'cancelled') !== H[1]) throw new Error('snapshot: the red before a cancelled second try was lost');
    if (on('completed', 'cancelled', GREEN_BEFORE) !== H[0]) throw new Error('snapshot: the green before a cancelled second try does not stand');
  });
  await check(() => {
    // A scheduled run on the head that was cut off is asked for, and the head is then no
    // green commit, though a push run on it was green before.
    const head = (record) => selectSnapshotCommit({
      history: H,
      borrowRecords: new Map([['5/cancelled', record], [1, { record: 'full' }]].filter(([, r]) => r)),
      runsByWorkflow: {
        'ci.yml': [run(5, 0, 'cancelled', { overLimit: undefined }), run(1, 0, 'success', { event: 'push' }), run(2, 1, 'success')],
        'lint.yml': [run(3, 0, 'success'), run(4, 1, 'success')].map((r) => ({ ...r, path: '.github/workflows/lint.yml' })),
      },
    });
    if (head(undefined)?.pending?.[0]?.key !== '5/cancelled') throw new Error('snapshot: a cancelled scheduled run on the head was not asked for');
    if (head({ overLimit: CUT_OFF })?.commit !== H[1]) throw new Error('snapshot: a head whose scheduled run was cut off was named');
    if (head({ overLimit: [] })?.commit !== H[0]) throw new Error('snapshot: a scheduled run that a person stopped took the head away');
  });
  await check(() => {
    // A replaced push alone on its commit, or behind it, cannot make the commit green whatever
    // ended it, so the distance-zero walk asks for nothing. The stable gate asks.
    const runsByWorkflow = {
      'ci.yml': [0, 1].map((at) => run(8 + at, at, 'cancelled', { event: 'push', overLimit: undefined })).concat(run(2, 2, 'success')),
      'lint.yml': [run(3, 0, 'success'), run(4, 2, 'success')].map((r) => ({ ...r, path: '.github/workflows/lint.yml' })),
    };
    const picked = selectSnapshotCommit({ history: H, runsByWorkflow });
    if (picked?.commit !== H[2]) throw new Error(`snapshot: a replaced push alone on its commit was asked for: ${JSON.stringify(picked?.pending)}`);
    const strict = releaseGateVerdict({ history: H, runsByWorkflow, requireDistanceZero: true });
    if (strict.ok || strict.pending.length !== 0 || !strict.refusals[0].includes('no run on the release commit has a verdict')) throw new Error(`distance zero: a cancelled run alone on the commit: ${JSON.stringify(strict)}`);
    const behind = { ...runsByWorkflow, 'ci.yml': [run(9, 1, 'cancelled', { run_attempt: 2, overLimit: undefined })] };
    if (releaseGateVerdict({ history: H, runsByWorkflow: behind, requireDistanceZero: true }).pending.length !== 0) throw new Error('distance zero: a later try behind the commit was asked for');
    if (releaseGateVerdict({ history: H, runsByWorkflow }).pending[0]?.key !== '8/cancelled') throw new Error('distance zero: the stable gate stopped asking why the nearest run was cancelled');
  });
  for (const event of FULL_BATTERY_EVENTS) await check(async () => {
    // A later try alone on the head, cancelled, is read all the same: the green try before
    // it stands (rule 5), and the head is named. In the live order, so both records are asked for.
    const asked = [];
    const { result } = await withBorrowRecords(
      (borrowRecords) => selectSnapshotCommit({
        history: H,
        borrowRecords,
        runsByWorkflow: {
          'ci.yml': [run(1, 0, 'cancelled', { event, run_attempt: 2, overLimit: undefined }), run(2, 1, 'success')],
          'lint.yml': [run(3, 0, 'success'), run(4, 1, 'success')].map((r) => ({ ...r, path: '.github/workflows/lint.yml' })),
        },
      }),
      async (wanted) => {
        asked.push(wanted.key ?? wanted.runId);
        return wanted.run ? { overLimit: [] } : wanted.before ? GREEN_BEFORE : { record: 'full' };
      }
    );
    const want = ['1/cancelled', '1/earlier', ...(event === 'push' ? [1] : [])];
    if (result?.commit !== H[0] || asked.join() !== want.join()) throw new Error(`snapshot: a green before a cancelled ${event} try, alone on the head: named ${result?.commit?.slice(0, 4)}, asked for ${asked.join()}`);
  });
  await check(() => {
    // Two runs on the head, one tried again and cancelled: the newer answer names it or not.
    const on = (event, conclusion, earlier) => selectSnapshotCommit({
      history: H,
      borrowRecords: new Map([['1/earlier', earlier], [1, { record: 'full' }]]),
      runsByWorkflow: {
        'ci.yml': [triedAgainAtFive(event, 0), run(4, 0, conclusion), run(2, 1, 'success')],
        'lint.yml': [run(3, 0, 'success'), run(4, 1, 'success')].map((r) => ({ ...r, path: '.github/workflows/lint.yml' })),
      },
    })?.commit;
    if (on('push', 'failure', GREEN_BEFORE) !== H[1]) throw new Error('snapshot: a cancelled later try of an older green outvoted a newer red on the head');
    if (on('schedule', 'success', RED_BEFORE) !== H[0]) throw new Error('snapshot: a cancelled later try of an older red outvoted a newer green on the head');
  });
  await check(() => {
    // FIRING CONTROL: nothing green anywhere names no commit.
    if (selectSnapshotCommit({ history: H, runsByWorkflow: { 'ci.yml': [run(1, 0, 'failure')], 'lint.yml': [] } }) !== null) {
      throw new Error('snapshot: a window with no green battery named a commit');
    }
    if (selectSnapshotCommit({ history: [], runsByWorkflow: {} }) !== null) throw new Error('snapshot: an empty window named a commit');
  });
  await check(() => {
    // The record carries exactly the fields a reader keys on, copied from the verdict.
    const v = both([run(1, 0, 'success')], [run(2, 0, 'success')]);
    const r = releaseGateRecord(v, { releaseCommit: H[0], requireDistanceZero: true });
    const keys = Object.keys(r).join();
    const row = Object.keys(r.workflows[0]).join();
    if (keys !== 'ok,releaseCommit,requireDistanceZero,distanceZero,workflows,refusals' || row !== 'file,name,runId,event,attempt,headSha,distance,conclusion,borrowedFrom') {
      throw new Error(`record: unexpected shape ${keys} / ${row}`);
    }
    if (!r.ok || !r.distanceZero || r.releaseCommit !== H[0] || r.workflows.length !== 2) throw new Error(`record: wrong values ${JSON.stringify(r)}`);
    const unread = releaseGateRecord(null, { releaseCommit: H[0] });
    if (unread.ok || unread.distanceZero || unread.workflows.length !== 0) throw new Error('record: an unread verdict did not record a refusal');
  });
  await check(async () => {
    // The live path, offline: the strict gate over a listing on an ANCESTOR
    // refuses as a verdict (exit 1), and over a listing ON the commit passes.
    const listing = (headIndex) => async (url) => {
      const m = /\/actions\/workflows\/([^/]+)\/runs\?branch=main&event=([a-z_]+)/.exec(url);
      const rows = m[2] === 'schedule' ? [{ ...run(7, headIndex, 'success'), path: `.github/workflows/${m[1]}` }] : [];
      return { ok: true, status: 200, headers: { get: () => null }, json: async () => ({ workflow_runs: rows }) };
    };
    const strictOn = (headIndex) => runReleaseGate({ releaseCommit: H[0], repo: 'o/r', token: 't', readHistory: () => H, fetchImpl: listing(headIndex), requireDistanceZero: true });
    const behind = await strictOn(1);
    const on = await strictOn(0);
    if (behind.exit !== EXIT_FINDINGS || behind.verdict?.distanceZero !== false) throw new Error(`gate: the strict gate passed a run one commit back (exit ${behind.exit})`);
    if (on.exit !== 0 || !on.verdict?.distanceZero || !on.lines.at(-1)?.includes('green in every workflow')) throw new Error(`gate: the strict gate refused runs on the commit (exit ${on.exit})`);
    const picked = await runSnapshotCommit({ from: H[0], repo: 'o/r', token: 't', readHistory: () => H, fetchImpl: listing(2) });
    if (picked.exit !== 0 || picked.record.commit !== H[2] || picked.record.offset !== 2 || picked.record.workflows.some((w) => w.distance !== 0)) {
      throw new Error(`snapshot: the live path named ${picked.record.commit} at ${picked.record.offset} (exit ${picked.exit})`);
    }
    const none = await runSnapshotCommit({ from: H[0], repo: 'o/r', token: 't', readHistory: () => H.slice(0, 2), fetchImpl: listing(3) });
    if (none.exit !== EXIT_FINDINGS || none.record.ok || none.record.commit !== null) throw new Error(`snapshot: a window with no green commit was not refused (exit ${none.exit})`);
    const unread = await runSnapshotCommit({ from: H[0], repo: 'o/r', token: '', readHistory: () => H, fetchImpl: listing(0) });
    if (unread.exit !== EXIT_PREREQUISITE_NOT_MET || !unread.lines[0].includes('NOT MEASURED')) throw new Error('snapshot: a missing token was not NOT MEASURED');
  });
  await check(() => {
    // The CLI's `--json` contract: stdout is ONE JSON record and nothing else,
    // the prose goes to stderr. Driven with no token, so no read happens and
    // the answer is NOT MEASURED (exit 2) with ok false on stdout.
    const self = fileURLToPath(import.meta.url);
    const env = { ...process.env, GITHUB_TOKEN: '', GITHUB_REPOSITORY: 'o/r' };
    for (const args of [['--release-gate', '--release-commit', H[0], '--require-distance-zero', '--json'], ['--snapshot-commit', '--from', H[0], '--json']]) {
      const res = spawnSync(process.execPath, [self, ...args], { encoding: 'utf8', env });
      const lines = res.stdout.split('\n').filter(Boolean);
      let parsed = null;
      try {
        parsed = JSON.parse(lines[0]);
      } catch {
        parsed = null;
      }
      if (res.status !== EXIT_PREREQUISITE_NOT_MET || lines.length !== 1 || parsed?.ok !== false || !res.stderr.includes('NOT MEASURED')) {
        throw new Error(`cli: ${args[0]} --json printed ${JSON.stringify(res.stdout)} (exit ${res.status}); stdout must be one JSON record`);
      }
    }
  });

  battery('release gate: a borrowed push verdict');
  // A covered push run of CI (HALF 4) carries the `Borrowed queue verdict`
  // job; when such a run decides, the gate re-reads the head commit's queue
  // run. `qrun(id, headIndex, conclusion, extra)` is a `merge_group` run of
  // ci.yml built, by default, on that commit's first parent in `H`.
  const qrun = (id, headIndex, conclusion, extra = {}) => ({
    id,
    path: '.github/workflows/ci.yml',
    event: 'merge_group',
    status: 'completed',
    conclusion,
    head_sha: H[headIndex],
    head_branch: `gh-readonly-queue/main/pr-7-${extra.base ?? H[headIndex + 1]}`,
    run_started_at: `2026-10-12T0${id % 10}:00:00Z`,
    run_attempt: 1,
    ...extra,
  });
  const pushRun = (id, headIndex, conclusion = 'success') => run(id, headIndex, conclusion, { event: 'push' });
  const lintGreen = (headIndex = 0) => ({ ...run(12, headIndex, 'success'), path: '.github/workflows/lint.yml' });
  const borrowedVerdict = (ciRuns, records, extra = {}) =>
    releaseGateVerdict({ history: H, runsByWorkflow: { 'ci.yml': ciRuns, 'lint.yml': [lintGreen()] }, borrowRecords: records, ...extra });
  const borrowed = (...queueRuns) => new Map([[11, { record: 'borrowed', queueRuns }]]);
  await check(() => {
    // Borrowed, and the head's queue run is green on the commit's first parent:
    // PASS, and the record row names the queue run.
    const v = borrowedVerdict([pushRun(11, 0)], borrowed(qrun(21, 0, 'success')));
    if (!v.ok || v.chosen[0].borrowedFrom !== 21 || !v.lines[0].includes('borrowed from queue run 21') || v.pending.length !== 0) {
      throw new Error(`borrowed: a green queue run on the right base must pass, naming it: ${JSON.stringify(v)}`);
    }
    const row = releaseGateRecord(v, { releaseCommit: H[0] }).workflows[0];
    if (row.borrowedFrom !== 21) throw new Error('borrowed: the --json record row does not name the queue run');
  });
  await check(() => {
    // The NEWEST queue attempt decides: a red one over an older green refuses,
    // naming both the push run and the queue run.
    const v = borrowedVerdict([pushRun(11, 0)], borrowed(qrun(21, 0, 'success'), qrun(22, 0, 'failure')));
    if (v.ok || !v.refusals.some((r) => r.includes('push run 11') && r.includes('queue run 22') && r.includes('concluded failure'))) {
      throw new Error(`borrowed: a newer red queue attempt was outvoted: ${v.refusals.join(' | ')}`);
    }
  });
  await check(() => {
    // THE NO-QUEUE-RUN CASE: borrowed, and no merge_group run on the sha.
    const v = borrowedVerdict([pushRun(11, 0)], borrowed());
    if (v.ok || !v.refusals.some((r) => r.includes('no merge_group run of the workflow is on'))) {
      throw new Error(`borrowed: no queue run on the sha must refuse: ${v.refusals.join(' | ')}`);
    }
    // ...and a merge_group run on ANOTHER sha, or a push run on this one, is no queue run.
    const other = borrowedVerdict([pushRun(11, 0)], borrowed(qrun(23, 1, 'success'), { ...pushRun(24, 0), head_branch: 'main' }));
    if (other.ok || !other.refusals.some((r) => r.includes('no merge_group run'))) throw new Error('borrowed: another sha or event was read as the queue run');
  });
  await check(() => {
    // The queue run was built on another base: its affected set is not this commit's.
    const v = borrowedVerdict([pushRun(11, 0)], borrowed(qrun(21, 0, 'success', { base: H[2] })));
    if (v.ok || !v.refusals.some((r) => r.includes('was built on') && r.includes(H[2].slice(0, 10)))) {
      throw new Error(`borrowed: a queue run on another base must refuse: ${v.refusals.join(' | ')}`);
    }
    const unreadable = borrowedVerdict([pushRun(11, 0)], borrowed({ ...qrun(21, 0, 'success'), head_branch: 'main' }));
    if (unreadable.ok || !unreadable.refusals.some((r) => r.includes('unreadable ref'))) throw new Error('borrowed: a queue run without a queue ref passed');
  });
  await check(() => {
    // A queue run still in progress, and one past the window's end, refuse too.
    const running = borrowedVerdict([pushRun(11, 0)], borrowed({ ...qrun(21, 0, null), status: 'in_progress' }));
    if (running.ok || !running.refusals.some((r) => r.includes('is in_progress'))) throw new Error('borrowed: an in-progress queue run passed');
    const edge = releaseGateVerdict({
      history: H.slice(0, 1),
      runsByWorkflow: { 'ci.yml': [pushRun(11, 0)], 'lint.yml': [lintGreen()] },
      borrowRecords: borrowed(qrun(21, 0, 'success')),
    });
    if (edge.ok || !edge.refusals.some((r) => r.includes('first parent') && r.includes('not known'))) throw new Error('borrowed: a parent outside the window passed');
  });
  await check(() => {
    // A push run WITHOUT the record job is a full push run: read as before.
    const v = borrowedVerdict([pushRun(11, 0)], new Map([[11, { record: 'full' }]]));
    if (!v.ok || v.chosen[0].borrowedFrom !== null) throw new Error(`borrowed: a full push run must read as before: ${JSON.stringify(v)}`);
  });
  await check(() => {
    // Nothing defaults a push run to full: no record means pending AND refused,
    // and a record that is an error refuses naming the error.
    const v = borrowedVerdict([pushRun(11, 0)], new Map());
    if (v.ok || v.pending.length !== 1 || v.pending[0].runId !== 11 || v.pending[0].headSha !== H[0] || v.pending[0].file !== 'ci.yml') {
      throw new Error(`borrowed: an unread record must be pending and refused: ${JSON.stringify(v)}`);
    }
    const noRecords = borrowedVerdict([pushRun(11, 0)], undefined);
    if (noRecords.ok || noRecords.pending.length !== 1) throw new Error('borrowed: a verdict asked with no records read a push run as full');
    const failed = borrowedVerdict([pushRun(11, 0)], new Map([[11, { error: 'HTTP 404' }]]));
    if (failed.ok || !failed.refusals.some((r) => r.includes('could not be read (HTTP 404)'))) throw new Error('borrowed: an error record passed');
    // lint.yml does not borrow: its push run needs no record.
    const lintPush = releaseGateVerdict({
      history: H,
      runsByWorkflow: { 'ci.yml': [run(1, 0, 'success')], 'lint.yml': [{ ...lintGreen(), event: 'push' }] },
      borrowRecords: new Map(),
    });
    if (!lintPush.ok || lintPush.pending.length !== 0) throw new Error('borrowed: a workflow that does not borrow asked for a record');
  });
  await check(() => {
    // Distance: a borrowed push ON the release commit is distance zero; one a
    // commit back is distance 1, read on that commit's own first parent.
    const zero = borrowedVerdict([pushRun(11, 0)], borrowed(qrun(21, 0, 'success')), { requireDistanceZero: true });
    if (!zero.ok || !zero.distanceZero) throw new Error(`borrowed: a borrowed push at distance 0 is not distance zero: ${zero.refusals.join(' | ')}`);
    const back = releaseGateVerdict({
      history: H,
      runsByWorkflow: { 'ci.yml': [pushRun(11, 1)], 'lint.yml': [lintGreen()] },
      borrowRecords: borrowed(qrun(21, 1, 'success')),
    });
    if (!back.ok || back.chosen[0].distance !== 1 || back.chosen[0].borrowedFrom !== 21 || back.distanceZero) {
      throw new Error(`borrowed: a borrowed push one commit back: ${JSON.stringify(back)}`);
    }
  });
  await check(() => {
    // The snapshot walk stops at an unread record rather than passing the commit over.
    const pend = selectSnapshotCommit({ history: H, runsByWorkflow: { 'ci.yml': [pushRun(11, 0)], 'lint.yml': [lintGreen()] }, borrowRecords: new Map() });
    if (pend?.pending?.[0]?.runId !== 11 || pend.offset !== 0) throw new Error(`borrowed: the snapshot walk passed an unread record over: ${JSON.stringify(pend)}`);
    const picked = selectSnapshotCommit({ history: H, runsByWorkflow: { 'ci.yml': [pushRun(11, 0)], 'lint.yml': [lintGreen()] }, borrowRecords: borrowed(qrun(21, 0, 'success')) });
    if (picked?.commit !== H[0]) throw new Error('borrowed: the snapshot did not pick a borrowed-green commit');
  });

  for (const requireDistanceZero of [false, true]) await check(() => {
    // Where distance zero is required, a push run that is red or behind the commit is refused
    // without its borrowed record, and no record could change that; the stable gate asks for it.
    for (const ciRun of [pushRun(11, 0, 'failure'), pushRun(11, 1), pushRun(11, 1, 'failure')]) {
      const told = (records) => releaseGateVerdict({ history: H, runsByWorkflow: { 'ci.yml': [ciRun], 'lint.yml': [lintGreen()] }, borrowRecords: records, requireDistanceZero });
      const label = `${ciRun.conclusion} on ${ciRun.head_sha.slice(0, 4)}, distance zero ${requireDistanceZero ? 'required' : 'not required'}`;
      const unread = told(new Map());
      if (unread.ok || unread.pending.length !== (requireDistanceZero ? 0 : 1)) throw new Error(`borrowed: ${label}: asked for ${unread.pending.length} record(s)`);
      const at = H.indexOf(ciRun.head_sha);
      const records = [new Map([[11, { record: 'full' }]]), borrowed(qrun(21, at, 'success')), borrowed(qrun(21, at, 'failure')), new Map([[11, { error: 'HTTP 404' }]])];
      if (requireDistanceZero && records.some((r) => told(r).ok || told(r).refusals.length === 0)) throw new Error(`borrowed: ${label}: a record opened a refused commit`);
    }
  });
  await check(() => {
    // So the snapshot walk passes a red head without a read, and stops at the green push behind it.
    const runsByWorkflow = { 'ci.yml': [pushRun(13, 0, 'failure'), pushRun(11, 1)], 'lint.yml': [lintGreen(), { ...lintGreen(1), id: 14 }] };
    const asked = selectSnapshotCommit({ history: H, runsByWorkflow, borrowRecords: new Map() });
    if (asked?.pending?.map((wanted) => wanted.runId).join() !== '11' || asked.offset !== 1) throw new Error(`borrowed: the snapshot walk asked for ${JSON.stringify(asked?.pending)}`);
    if (selectSnapshotCommit({ history: H, runsByWorkflow, borrowRecords: borrowed(qrun(21, 1, 'success')) })?.commit !== H[1]) throw new Error('borrowed: the snapshot did not pick the green push behind a red one');
  });

  // -- The live half of the borrowed path, on a stub transport.
  const stubApi = (route) => {
    const calls = [];
    const fetchImpl = async (url) => {
      calls.push(url);
      const r = route(url);
      if (r === undefined) throw new Error(`stub transport: unexpected URL ${url}`);
      if (r.throws) throw r.throws;
      const status = r.status ?? 200;
      return { ok: status >= 200 && status < 300, status, headers: { get: () => null }, json: async () => r.body };
    };
    return { calls, fetchImpl };
  };
  const recordJob = { name: BORROWED_VERDICT_JOB_NAME, conclusion: 'success' };
  const liveRoute = ({ ciRuns, jobs = [recordJob], jobsStatus = 200, queueRuns = [qrun(21, 0, 'success')] }) => (url) => {
    const listing = /\/actions\/workflows\/([^/]+)\/runs\?branch=main&event=([a-z_]+)&per_page/.exec(url);
    if (listing) {
      const [, file, event] = listing;
      const runs = file === 'ci.yml' ? ciRuns : [lintGreen()];
      return { body: { workflow_runs: runs.filter((r) => r.event === event) } };
    }
    if (/\/actions\/runs\/\d+\/(?:attempts\/1\/jobs\?|jobs\?filter=latest&)per_page=100&page=1$/.test(url)) return { status: jobsStatus, body: { total_count: jobs.length, jobs } };
    if (/\/actions\/workflows\/ci\.yml\/runs\?event=merge_group&head_sha=[0-9a-f]{40}&per_page=20$/.test(url)) return { body: { workflow_runs: queueRuns } };
    return undefined;
  };
  const liveGate = async (route, extra = {}) => {
    const { calls, fetchImpl } = stubApi(route);
    const result = await runReleaseGate({ releaseCommit: H[0], repo: 'o/r', token: 't', readHistory: () => H, fetchImpl, sleep: async () => {}, ...extra });
    return { ...result, calls };
  };
  await check(async () => {
    // Borrowed, end to end: one jobs read, one merge_group read, PASS.
    const g = await liveGate(liveRoute({ ciRuns: [pushRun(11, 0)] }));
    const jobsReads = g.calls.filter((u) => u.includes('/actions/runs/11/jobs'));
    const queueReads = g.calls.filter((u) => u.includes('event=merge_group'));
    if (g.exit !== 0 || g.verdict.chosen[0].borrowedFrom !== 21 || jobsReads.length !== 1 || queueReads.length !== 1 || !queueReads[0].includes(`head_sha=${H[0]}`)) {
      throw new Error(`borrowed live: exit ${g.exit}, ${jobsReads.length} jobs read(s), ${queueReads.length} queue read(s): ${g.lines.join(' | ')}`);
    }
  });
  await check(async () => {
    // A push run without the record job: read as before, and NO merge_group read.
    const g = await liveGate(liveRoute({ ciRuns: [pushRun(11, 0)], jobs: [{ name: 'Test Core', conclusion: 'success' }, { ...recordJob, name: 'Borrowed queue verdicts' }] }));
    if (g.exit !== 0 || g.verdict.chosen[0].borrowedFrom !== null || g.calls.some((u) => u.includes('event=merge_group'))) {
      throw new Error(`borrowed live: a full push run read a queue run or refused (exit ${g.exit})`);
    }
    // A record job that was SKIPPED (a push that was not covered) is a full run too.
    const skipped = await liveGate(liveRoute({ ciRuns: [pushRun(11, 0)], jobs: [{ ...recordJob, conclusion: 'skipped' }] }));
    if (skipped.exit !== 0 || skipped.calls.some((u) => u.includes('event=merge_group'))) throw new Error('borrowed live: a skipped record job read as borrowed');
  });
  await check(async () => {
    // A push run whose second try was cancelled: the first try decides, and its
    // borrowed record is read on that attempt too, not on the cancelled one.
    const stopped = { ...pushRun(11, 0), conclusion: 'cancelled', run_attempt: 2 };
    const route = liveRoute({ ciRuns: [stopped] });
    const g = await liveGate((url) => (url.endsWith('/actions/runs/11/attempts/1') ? { body: { conclusion: 'success', run_started_at: '2026-10-12T01:00:00Z' } }
      : url.includes('/actions/runs/11/attempts/2/jobs?') ? { body: { jobs: [] } } : route(url)));
    if (g.exit !== 0 || g.verdict.chosen[0].attempt !== 1 || g.verdict.chosen[0].borrowedFrom !== 21 || !g.calls.some((u) => u.includes('/actions/runs/11/attempts/1/jobs'))) throw new Error(`borrowed live: a green first try before a cancelled one: exit ${g.exit}, ${g.lines.join(' | ')}`);
  });
  await check(async () => {
    // A line of pushes that were replaced while they waited, one record each: as many as the
    // cap are read and passed over, and one more is NOT MEASURED, with what fills it and the way out.
    const inLine = (length) => {
      const line = [H[0], ...Array.from({ length }, (_, i) => String(i + 1).padStart(40, 'a'))];
      const replaced = line.slice(0, length).map((head_sha, i) => ({ ...pushRun(1000 + i, 0), head_sha, conclusion: 'cancelled' }));
      return liveGate(liveRoute({ ciRuns: [...replaced, { ...run(1, 0, 'success'), head_sha: line[length] }], jobs: [] }), { readHistory: () => line });
    };
    const full = await inLine(BORROW_RECORD_READS);
    if (full.exit !== 0 || full.verdict.chosen[0].distance !== BORROW_RECORD_READS) throw new Error(`cap: ${BORROW_RECORD_READS} replaced pushes: exit ${full.exit}, ${full.lines.join(' | ')}`);
    const over = await inLine(BORROW_RECORD_READS + 1);
    if (over.exit !== EXIT_PREREQUISITE_NOT_MET || !['pushes that were replaced while they waited;', 'on the snapshot lane too many commits have a green push run', 'Try again when the run in progress on main has ended'].every((words) => over.lines[0].includes(words))) throw new Error(`cap: one more: exit ${over.exit}, ${over.lines.join(' | ')}`);
  });
  await check(async () => {
    // A caller that names no event gets the attempt's own: a push without a job was replaced.
    const { fetchImpl } = stubApi((url) => ({ body: url.includes('/jobs?') ? { jobs: [] } : { conclusion: 'cancelled', event: 'push' } }));
    const earlier = await readEarlierAnswer({ repo: 'o/r', token: 't', runId: 11, before: 2, fetchImpl });
    if (earlier.attempt !== null) throw new Error(`borrowed live: an earlier attempt read without its event: ${JSON.stringify(earlier)}`);
  });
  await check(async () => {
    // The jobs read fails: REFUSED (exit 1, naming the read), not passed and not NOT MEASURED.
    const g = await liveGate(liveRoute({ ciRuns: [pushRun(11, 0)], jobsStatus: 404 }));
    if (g.exit !== EXIT_FINDINGS || !g.lines.some((l) => l.startsWith('::error::release refused') && l.includes('could not be read') && l.includes('HTTP 404'))) {
      throw new Error(`borrowed live: a failed jobs read must refuse: exit ${g.exit}, ${g.lines.join(' | ')}`);
    }
  });
  await check(async () => {
    // A schedule run decides: unchanged, and no jobs or queue read at all.
    const g = await liveGate(liveRoute({ ciRuns: [run(1, 0, 'success'), pushRun(11, 1)] }));
    if (g.exit !== 0 || g.calls.some((u) => u.includes('/jobs') || u.includes('event=merge_group'))) {
      throw new Error(`borrowed live: a schedule-decided gate read a push run's record (exit ${g.exit})`);
    }
  });
  await check(async () => {
    // Borrowed with a red head queue run, live: refused naming both runs.
    const g = await liveGate(liveRoute({ ciRuns: [pushRun(11, 0)], queueRuns: [qrun(21, 0, 'success'), qrun(22, 0, 'failure')] }));
    if (g.exit !== EXIT_FINDINGS || !g.lines.some((l) => l.includes('push run 11') && l.includes('queue run 22'))) {
      throw new Error(`borrowed live: a red head queue run passed (exit ${g.exit})`);
    }
    // The snapshot lane reads the same record and names the borrowed-green commit.
    const { fetchImpl } = stubApi(liveRoute({ ciRuns: [pushRun(11, 0)] }));
    const snap = await runSnapshotCommit({ from: H[0], repo: 'o/r', token: 't', readHistory: () => H, fetchImpl, sleep: async () => {} });
    if (snap.exit !== 0 || snap.record.commit !== H[0] || snap.record.workflows[0].borrowedFrom !== 21) {
      throw new Error(`borrowed live: the snapshot lane did not read the record (exit ${snap.exit})`);
    }
  });
  await check(async () => {
    // FIRING CONTROL for the read loop: every round reads only what is pending.
    let reads = 0;
    const { result } = await withBorrowRecords(
      (records) => (records.has(1) ? { ok: true, pending: [] } : { pending: [{ runId: 1 }] }),
      async () => {
        reads += 1;
        return { record: 'full' };
      }
    );
    if (!result.ok || reads !== 1) throw new Error(`borrowed: the read loop read ${reads} record(s)`);
    if (!(await threwAsync(() => withBorrowRecords(() => ({ pending: [{ runId: 1 }] }), async () => ({ record: 'full' }))))) {
      throw new Error('borrowed: a record that stays pending after its read looped or passed');
    }
  });

  battery('queue verdict: the push probe');
  // Three pushed commits, head first: Q[0] <- Q[1] <- Q[2] <- BEFORE.
  const qsha = (n) => n.toString(16).repeat(40).slice(0, 40);
  const Q = [qsha(10), qsha(11), qsha(12)];
  const BEFORE = qsha(13);
  const parentOf = (i) => (i + 1 < Q.length ? Q[i + 1] : BEFORE);
  const compareBody = (extra = {}) => ({
    status: 'ahead',
    ahead_by: Q.length,
    commits: [...Q].reverse().map((s, k) => ({ sha: s, parents: [{ sha: parentOf(Q.length - 1 - k) }] })),
    ...extra,
  });
  const queueOf = (i, conclusion = 'success', extra = {}) => ({
    id: 500 + i,
    path: '.github/workflows/ci.yml',
    event: 'merge_group',
    status: 'completed',
    conclusion,
    head_sha: Q[i],
    head_branch: `gh-readonly-queue/main/pr-${40 + i}-${extra.base ?? parentOf(i)}`,
    run_started_at: '2026-11-08T10:00:00Z',
    ...extra,
  });
  const probeRoute = ({ compare = compareBody(), compareStatus = 200, queue = (i) => [queueOf(i)], queueStatus = 200 } = {}) => (url) => {
    if (url === `https://api.github.com/repos/o/r/compare/${BEFORE}...${Q[0]}?per_page=100`) return { status: compareStatus, body: compare };
    const listing = /\/actions\/workflows\/ci\.yml\/runs\?event=merge_group&head_sha=([0-9a-f]{40})&per_page=20$/.exec(url);
    if (listing) return { status: queueStatus, body: { workflow_runs: queue(Q.indexOf(listing[1])) } };
    return undefined;
  };
  const probe = async (route = probeRoute(), extra = {}) => {
    const { calls, fetchImpl } = stubApi(route);
    const result = await runQueueVerdict({ before: BEFORE, after: Q[0], repo: 'o/r', token: 't', fetchImpl, sleep: async () => {}, ...extra });
    return { ...result, calls, rendered: renderQueueVerdict(result) };
  };
  await check(async () => {
    // Every commit covered: COVERED, one row per commit head first, from the
    // compare and the three listings alone: no jobs list is read, because
    // nothing the queue's jobs say decides Test Core or Test UI (#43502).
    const p = await probe();
    if (!p.covered || p.rows.map((r) => r.runId).join() !== '500,501,502' || p.headRun !== 500 || p.calls.length !== 4) {
      throw new Error(`probe: three green commits must be covered: ${JSON.stringify(p)}`);
    }
    if (!p.rendered.output.includes('covered=true\n') || !p.rendered.output.includes('runs=500,501,502\n')) {
      throw new Error(`probe: the outputs of a covered push: ${p.rendered.output}`);
    }
  });
  // ⭐ THE THREE DELIBERATE REDS the seat named: a missing, a red and a
  // wrong-base queue run each mean NOT COVERED, so the push runs in full.
  await check(async () => {
    const p = await probe(probeRoute({ queue: (i) => (i === 2 ? [] : [queueOf(i)]) }));
    if (p.covered || !p.reason.includes(`no merge_group run of the workflow is on ${Q[2].slice(0, 10)}`) || !p.rendered.output.includes('covered=false\n')) {
      throw new Error(`probe: a commit with no queue run was covered: ${JSON.stringify(p)}`);
    }
  });
  await check(async () => {
    const p = await probe(probeRoute({ queue: (i) => (i === 1 ? [queueOf(i, 'success', { run_started_at: '2026-11-08T09:00:00Z' }), queueOf(i, 'failure', { id: 601 })] : [queueOf(i)]) }));
    if (p.covered || !p.reason.includes('queue run 601') || !p.reason.includes('concluded failure')) {
      throw new Error(`probe: a red (newest) queue run was covered: ${JSON.stringify(p)}`);
    }
  });
  await check(async () => {
    const p = await probe(probeRoute({ queue: (i) => [queueOf(i, 'success', i === 0 ? { base: BEFORE } : {})] }));
    if (p.covered || !p.reason.includes('was built on') || !p.reason.includes(BEFORE.slice(0, 10))) {
      throw new Error(`probe: a queue run on another base was covered: ${JSON.stringify(p)}`);
    }
  });
  await check(async () => {
    // Still running, and cancelled.
    const running = await probe(probeRoute({ queue: (i) => [queueOf(i, null, i === 0 ? { status: 'in_progress' } : {})] }));
    if (running.covered || !running.reason.includes('is in_progress')) throw new Error('probe: an in-progress queue run was covered');
    const cancelled = await probe(probeRoute({ queue: (i) => [queueOf(i, i === 0 ? 'cancelled' : 'success')] }));
    if (cancelled.covered || !cancelled.reason.includes('concluded cancelled')) throw new Error('probe: a cancelled queue run was covered');
  });
  await check(async () => {
    // A zero (or missing) `before`: not covered, and nothing is read.
    for (const before of ['0'.repeat(40), '', 'not-a-sha']) {
      const p = await probe(probeRoute(), { before });
      if (p.covered || p.calls.length !== 0 || !p.reason.includes('previous head')) throw new Error(`probe: before '${before}' was walked: ${JSON.stringify(p)}`);
    }
    const noHead = await probe(probeRoute(), { after: '' });
    if (noHead.covered || noHead.calls.length !== 0) throw new Error('probe: a push with no head sha was walked');
  });
  await check(async () => {
    // Over the cap, a force-push (not `ahead`), a merge commit, a walk that
    // never reaches `before`: not covered.
    const over = await probe(probeRoute({ compare: compareBody({ ahead_by: QUEUE_VERDICT_COMMIT_CAP + 1 }) }));
    if (over.covered || !over.reason.includes('over the cap')) throw new Error('probe: a push over the cap was covered');
    const forced = await probe(probeRoute({ compare: compareBody({ status: 'diverged' }) }));
    if (forced.covered || !forced.reason.includes("'diverged'")) throw new Error('probe: a diverged compare was covered');
    const merge = compareBody();
    merge.commits[1] = { ...merge.commits[1], parents: [...merge.commits[1].parents, { sha: BEFORE }] };
    const merged = await probe(probeRoute({ compare: merge }));
    if (merged.covered || !merged.reason.includes('2 parents')) throw new Error('probe: a merge commit was covered');
    const gap = compareBody();
    gap.commits.splice(1, 1);
    const lost = await probe(probeRoute({ compare: gap }));
    if (lost.covered || !lost.reason.includes('not in the compare')) throw new Error('probe: a broken walk was covered');
    if (pushedCommits({ before: BEFORE, after: Q[0], compare: compareBody(), cap: 2 }).reason === null) throw new Error('probe: the walk ignored its cap');
  });
  await check(async () => {
    // The API refusing: a 403 on the compare, a 500 that outlives its retries
    // on a listing, an answer with no array, a crash. Each is NOT COVERED.
    const forbidden = await probe(probeRoute({ compareStatus: 403 }));
    if (forbidden.covered || !forbidden.reason.includes('could not be read') || !forbidden.reason.includes('HTTP 403')) throw new Error('probe: a 403 compare was covered');
    const flaky = await probe(probeRoute({ queueStatus: 500 }));
    if (flaky.covered || !flaky.reason.includes('HTTP 500')) throw new Error('probe: a 500 listing was covered');
    const shapeless = await probe(probeRoute({ compare: { status: 'ahead', ahead_by: 3 } }));
    if (shapeless.covered || !shapeless.reason.includes('no commits array')) throw new Error('probe: a compare without commits was covered');
    const crash = await probe(() => ({ throws: new Error('boom') }));
    if (crash.covered || !crash.reason.includes('boom')) throw new Error('probe: a crashed transport was covered');
    const unauth = await probe(probeRoute(), { token: '' });
    if (unauth.covered || unauth.calls.length !== 0) throw new Error('probe: a probe with no token read or was covered');
  });
  await check(() => {
    // The deciding queue run: newest by start then id, merge_group of ci.yml only.
    const runs = [queueOf(0, 'failure'), queueOf(0, 'success', { id: 700, run_started_at: '2026-11-08T11:00:00Z' }), { ...queueOf(0, 'success', { id: 800, run_started_at: '2026-11-08T12:00:00Z' }), event: 'push' }, { ...queueOf(0, 'success', { id: 900, run_started_at: '2026-11-08T12:00:00Z' }), path: '.github/workflows/lint.yml' }];
    if (decidingQueueRun(runs, Q[0])?.id !== 700) throw new Error(`probe: decidingQueueRun picked ${decidingQueueRun(runs, Q[0])?.id}`);
    if (queueRunBase({ head_branch: `gh-readonly-queue/main/pr-9-${BEFORE}` }) !== BEFORE || queueRunBase({ head_branch: 'gh-readonly-queue/next/pr-9-' + BEFORE }) !== null) {
      throw new Error('probe: queueRunBase read a ref it should not');
    }
  });
  await check(() => {
    // The rendered reason is ONE output line whatever the reason holds.
    const { output } = renderQueueVerdict({ covered: false, reason: 'a\nb', rows: [], headRun: null });
    if (output.split('\n').filter(Boolean).length !== 4 || !output.includes('reason=a b\n')) throw new Error(`probe: the outputs are not four lines: ${output}`);
  });
  await check(() => {
    // The CLI: with no token it decides NOT COVERED, exits 0 and writes the outputs.
    const self = fileURLToPath(import.meta.url);
    const out = join(mkdtempSync(join(tmpdir(), 'queue-verdict-')), 'out');
    const env = { ...process.env, GITHUB_TOKEN: '', GITHUB_REPOSITORY: 'o/r', GITHUB_OUTPUT: out, GITHUB_STEP_SUMMARY: '' };
    const res = spawnSync(process.execPath, [self, '--queue-verdict', '--before', BEFORE, '--after', Q[0]], { encoding: 'utf8', env });
    const written = existsSync(out) ? readFileSync(out, 'utf8') : '';
    if (res.status !== 0 || !res.stdout.includes('NOT COVERED') || !written.includes('covered=false\n')) {
      throw new Error(`probe cli: exit ${res.status}, stdout ${JSON.stringify(res.stdout)}, outputs ${JSON.stringify(written)}`);
    }
  });
  // -- The ci.yml wiring the borrowed path depends on.
  const ciYml = readFileSync(fileURLToPath(new URL('../../.github/workflows/ci.yml', import.meta.url)), 'utf8');
  await check(() => {
    const findings = borrowedVerdictWiring(ciYml);
    if (findings.length > 0) throw new Error(`wiring: the checked-in ci.yml: ${findings.join(' | ')}`);
  });
  await check(() => {
    const cut = ciYml.replace(`    name: ${BORROWED_VERDICT_JOB_NAME}\n`, '    name: Borrowed verdict\n');
    if (cut === ciYml) throw new Error('wiring: the record job name anchor did not match, so this case tests nothing');
    if (!borrowedVerdictWiring(cut).some((f) => f.includes('the name the release gate reads'))) throw new Error('wiring: a renamed record job passed');
  });
  await check(() => {
    const cut = ciYml.replace("    if: always() && needs.queue-verdict.outputs.covered != 'true'\n", "    if: always() && needs.queue-verdict.outputs.covered == 'false'\n");
    if (cut === ciYml) throw new Error("wiring: the != 'true' anchor did not match, so this case tests nothing");
    if (!borrowedVerdictWiring(cut).some((f) => f.includes("literal 'true'"))) throw new Error("wiring: a covered read against 'false' passed");
  });
  await check(() => {
    for (const [id, needs, more] of [
      ['temporal-conformance-drivers', 'filter', '[filter, queue-verdict]'],
      ['temporal-conformance-packages', 'filter', '[filter, queue-verdict]'],
      ['temporal-conformance', '[temporal-conformance-drivers, temporal-conformance-packages, filter]', '[temporal-conformance-drivers, temporal-conformance-packages, filter, queue-verdict]'],
    ]) {
      const cut = ciYml.replace(`\n  ${id}:\n`, '\n  CUT:\n').replace(/\n {2}CUT:\n[\s\S]*?\n {4}needs: .*\n/, (head) => head.replace(`    needs: ${needs}\n`, `    needs: ${more}\n`).replace('\n  CUT:\n', `\n  ${id}:\n`));
      if (cut === ciYml) throw new Error(`wiring: the ${id} needs: anchor did not match, so this case tests nothing`);
      if (!borrowedVerdictWiring(cut).some((f) => f.includes(`main-only job \`${id}\``))) throw new Error(`wiring: main-only job ${id} reading the probe passed`);
    }
  });
  // #43502: each of the six test jobs, made to read the probe, and the shards
  // made to read its record job: a push would borrow a verdict nobody gave.
  const jobHead = (id) => `\n  ${id}:\n`;
  const inJob = (id, from, to) => {
    const at = ciYml.indexOf(jobHead(id));
    const hit = at === -1 ? -1 : ciYml.indexOf(from, at);
    const next = at === -1 ? -1 : ciYml.slice(at + jobHead(id).length).search(/\n {2}[A-Za-z0-9_-]+:\n/);
    if (hit === -1 || (next !== -1 && hit > at + jobHead(id).length + next)) throw new Error(`wiring: job ${id} carries no ${JSON.stringify(from)}, so this case tests nothing`);
    return ciYml.slice(0, hit) + to + ciYml.slice(hit + from.length);
  };
  await check(() => {
    for (const id of ['test-plan', 'test', 'test-gate', 'test-ui-plan', 'test-ui', 'test-ui-gate']) {
      for (const probeJob of [QUEUE_VERDICT_JOB, BORROWED_VERDICT_JOB]) {
        const findings = borrowedVerdictWiring(inJob(id, '\n    needs: ', `\n    needs: ${probeJob} # `));
        if (!findings.some((f) => f.includes(`main-only job \`${id}\``))) throw new Error(`wiring: ${id} reading ${probeJob} passed`);
      }
    }
  });
  await check(() => {
    // ... and each Test UI job, put back into the queue or onto a draft on its own.
    for (const id of QUEUE_SKIPPED_JOBS) {
      for (const [term, back] of [[" && github.event_name != 'merge_group'", 'in the queue'], [' && !github.event.pull_request.draft', 'on a draft']]) {
        const findings = borrowedVerdictWiring(inJob(id, term, ''));
        if (findings.length !== 1 || !findings[0].includes(`job \`${id}\`'s if:`)) throw new Error(`wiring: ${id} back ${back} gave ${JSON.stringify(findings)}`);
      }
    }
  });
  await check(() => {
    // ... and each Test Core job, put onto a draft, taken out of the queue, or
    // handing its selection a cut, no group base, or the pull request's
    // narrowing on every event.
    const [name] = TEST_CORE_SELECTION_ENV;
    const base = TEST_CORE_SELECTION_ENV.find((line) => line.startsWith('OS_SHARD_MERGE_GROUP_BASE_SHA:'));
    const narrow = TEST_CORE_SELECTION_ENV.find((line) => line.startsWith('OS_SHARD_NARROW:'));
    const selection = (id) => `job \`${id}\` hands its selection`;
    for (const id of QUEUE_TEST_CORE_JOBS) {
      for (const [from, to, want] of [
        [' && !github.event.pull_request.draft', '', `job \`${id}\`'s if:`],
        ['!cancelled() && ', "!cancelled() && github.event_name != 'merge_group' && ", `job \`${id}\`'s if:`],
        ["needs.filter.outputs.core != 'false'", "github.event_name != 'merge_group' && needs.filter.outputs.core != 'false'", `job \`${id}\`'s if:`],
        [name, `${name}\n          OS_SHARD_ONLY: \${{ github.event_name == 'merge_group' && '@objectstack/runtime' || '' }}`, selection(id)],
        [`          ${base}\n`, '', selection(id)],
        [narrow, "OS_SHARD_NARROW: 'true'", selection(id)],
      ]) {
        const findings = borrowedVerdictWiring(inJob(id, from, to));
        if (findings.length !== 1 || !findings[0].includes(want)) throw new Error(`wiring: ${id} with ${JSON.stringify(from)} as ${JSON.stringify(to)} gave ${JSON.stringify(findings)}`);
      }
    }
  });
  await check(() => {
    const cut = ciYml.replace(`    if: ${QUEUE_VERDICT_IF}\n`, "    if: github.event_name != 'pull_request'\n");
    if (cut === ciYml) throw new Error("wiring: the probe's if: anchor did not match, so this case tests nothing");
    if (!borrowedVerdictWiring(cut).some((f) => f.includes(`\`${QUEUE_VERDICT_JOB}\`'s if:`))) throw new Error('wiring: a probe off push-only passed');
  });

  battery('push base: the commit a push run diffs from');
  // Five commits, head first: BP[0] is the pushed head, BP[1] the previous push.
  const BP = [1, 2, 3, 4, 5].map((n) => (n + 5).toString(16).repeat(40).slice(0, 40));
  const basePush = (i, conclusion = 'success', extra = {}) => ({
    id: 900 + i,
    path: '.github/workflows/ci.yml',
    event: 'push',
    status: 'completed',
    conclusion,
    head_sha: BP[i],
    head_branch: 'main',
    ...extra,
  });
  await check(() => {
    // Every push has its own finished run: the answer is the previous push,
    // which is what `github.event.before` said before this half existed.
    const got = pushBase({ history: BP, runs: [basePush(1), basePush(2)] });
    if (got.base !== BP[1] || got.distance !== 1 || got.runId !== 901) throw new Error(`push base: ${JSON.stringify(got)}`);
  });
  await check(() => {
    // ⭐ The case this half exists for: the previous two pushes were replaced
    // while they waited, so their runs are `cancelled`. The base is the commit
    // under them, and the run covers all three merges.
    const got = pushBase({ history: BP, runs: [basePush(1, 'cancelled'), basePush(2, 'cancelled'), basePush(3)] });
    if (got.base !== BP[3] || got.distance !== 3) throw new Error(`push base: two replaced pushes were not skipped: ${JSON.stringify(got)}`);
  });
  await check(() => {
    // A red run reached a verdict and is a base; its red is the card's.
    const got = pushBase({ history: BP, runs: [basePush(1, 'failure'), basePush(2)] });
    if (got.base !== BP[1]) throw new Error(`push base: a red run was passed over: ${JSON.stringify(got)}`);
  });
  await check(() => {
    // Passed over, each one: a run still going (a re-run in progress), every
    // conclusion outside the closed list, another event, another branch,
    // another workflow file, and the head's own run.
    const noBase = [
      basePush(1, null, { status: 'in_progress' }),
      basePush(1, 'skipped'),
      basePush(1, 'timed_out'),
      basePush(1, 'startup_failure'),
      basePush(1, 'success', { event: 'schedule' }),
      basePush(1, 'success', { head_branch: 'next' }),
      basePush(1, 'success', { path: '.github/workflows/lint.yml' }),
      basePush(0),
    ];
    for (const run of noBase) {
      const got = pushBase({ history: BP, runs: [run, basePush(4)] });
      if (got.base !== BP[4]) throw new Error(`push base: ${JSON.stringify(run)} was taken as a base: ${JSON.stringify(got)}`);
    }
  });
  await check(() => {
    // No ancestor with a verdict, a run on a commit off the line, no history:
    // the empty base and a reason, never a guess.
    const off = pushBase({ history: BP, runs: [basePush(1, 'cancelled'), { ...basePush(1), head_sha: 'e'.repeat(40) }] });
    if (off.base !== '' || !off.reason.includes('4 first-parent ancestor(s)')) throw new Error(`push base: ${JSON.stringify(off)}`);
    const bare = pushBase({ history: [], runs: [basePush(1)] });
    if (bare.base !== '' || !bare.reason.includes('not a 40-hex sha')) throw new Error(`push base: ${JSON.stringify(bare)}`);
  });
  await check(() => {
    // The first-parent line: a merge commit's second parent is not walked, and
    // the walk stops where the listing does.
    const commits = [
      { sha: BP[0], parents: [{ sha: BP[1] }, { sha: 'e'.repeat(40) }] },
      { sha: 'e'.repeat(40), parents: [{ sha: BP[3] }] },
      { sha: BP[1], parents: [{ sha: BP[2] }] },
      { sha: BP[2], parents: [{ sha: BP[3] }] },
    ];
    const line = firstParentLine(BP[0], commits);
    if (line.join() !== [BP[0], BP[1], BP[2]].join()) throw new Error(`push base: the first-parent line read ${line}`);
  });
  const bothSuites = (core = 'success', ui = 'success') => [['Test Core', core], ['Test UI', ui]].filter(([, c]) => c).map(([name, conclusion]) => ({ name, conclusion }));
  const baseRoute = ({ commits = BP.map((sha, i) => ({ sha, parents: i + 1 < BP.length ? [{ sha: BP[i + 1] }] : [] })), commitsStatus = 200, runs = [basePush(1, 'cancelled'), basePush(2)], runsStatus = 200, jobs = {}, jobsStatus = 200 } = {}) => (url) => {
    if (url === `https://api.github.com/repos/o/r/commits?sha=${BP[0]}&per_page=${PUSH_BASE_WINDOW}`) return { status: commitsStatus, body: commits };
    if (/\/actions\/workflows\/ci\.yml\/runs\?branch=main&event=push&status=completed&per_page=100&page=1$/.test(url)) return { status: runsStatus, body: { workflow_runs: runs } };
    const listed = /\/actions\/runs\/(\d+)\/jobs\?filter=latest&per_page=100&page=1$/.exec(url);
    if (listed) return { status: jobsStatus, body: { jobs: jobs[listed[1]] ?? bothSuites() } };
    return undefined;
  };
  const resolve = async (route = baseRoute(), extra = {}) => {
    const { calls, fetchImpl } = stubApi(route);
    const result = await runPushBase({ after: BP[0], repo: 'o/r', token: 't', fetchImpl, sleep: async () => {}, ...extra });
    return { ...result, calls, rendered: renderPushBase(result, BP[0]) };
  };
  await check(async () => {
    // The live read: one commits listing, one page of runs, the jobs of the run
    // the rule picks, and the outputs.
    const r = await resolve();
    if (r.base !== BP[2] || r.distance !== 2 || r.calls.length !== 3) throw new Error(`push base live: ${JSON.stringify(r)}`);
    if (!r.rendered.output.startsWith(`base=${BP[2]}\ndistance=2\nreason=\n`)) throw new Error(`push base live: the outputs: ${r.rendered.output}`);
  });
  await check(async () => {
    // Every failed read is the EMPTY base with its reason: a refused listing,
    // a body that is no array, a crashed transport, no token, no head.
    const refused = await resolve(baseRoute({ runsStatus: 403 }));
    if (refused.base !== '' || !refused.reason.includes('could not be read')) throw new Error(`push base live: a refused read: ${JSON.stringify(refused)}`);
    const shapeless = await resolve(baseRoute({ commits: { message: 'x' } }));
    if (shapeless.base !== '' || !shapeless.reason.includes('no commit array')) throw new Error('push base live: a shapeless listing gave a base');
    const jobless = await resolve(baseRoute({ jobsStatus: 403 }));
    if (jobless.base !== '' || !jobless.reason.includes('could not be read')) throw new Error(`push base live: a run whose jobs were not read was a base: ${JSON.stringify(jobless)}`);
    const crash = await resolve(() => ({ throws: new Error('boom') }));
    if (crash.base !== '' || !crash.reason.includes('boom')) throw new Error('push base live: a crashed transport gave a base');
    const unauth = await resolve(baseRoute(), { token: '' });
    if (unauth.base !== '' || unauth.calls.length !== 0) throw new Error('push base live: a resolver with no token read or gave a base');
    const headless = await resolve(baseRoute(), { after: '' });
    if (headless.base !== '' || headless.calls.length !== 0) throw new Error('push base live: a resolver with no head read or gave a base');
    if (!refused.rendered.output.startsWith('base=\ndistance=\nreason=') || !refused.rendered.lines[0].includes('NO BASE')) {
      throw new Error(`push base live: the outputs of no base: ${refused.rendered.output}`);
    }
  });
  await check(async () => {
    // ⭐ A run stopped by hand that ends `failure` (51247813245): the shards are
    // cancelled and `Test Core` has no job. It is passed over, and so is one
    // whose suite was skipped or cancelled. A red suite is an answer.
    const runs = [basePush(1, 'failure'), basePush(2)];
    // ⭐ So is one whose green or red aggregate stands over a shard that was
    // cancelled or never ended; a red or skipped shard changes nothing.
    const shard = (suite, conclusion) => [...bothSuites(), { name: `${suite} (2/14)`, conclusion }];
    const cases = [
      [bothSuites(null), BP[2]],
      [bothSuites('success', 'skipped'), BP[2]],
      [bothSuites('cancelled'), BP[2]],
      [bothSuites('failure'), BP[1]],
      [shard('Test Core', 'cancelled'), BP[2]],
      [shard('Test UI', 'cancelled'), BP[2]],
      [shard('Test Core', null), BP[2]],
      [shard('Test Core', 'failure'), BP[1]],
      [shard('Test UI', 'skipped'), BP[1]],
      [shard('Dogfood Regression Gate', 'cancelled'), BP[1]],
    ];
    for (const [stopped, want] of cases) {
      const r = await resolve(baseRoute({ runs, jobs: { 901: stopped } }));
      if (r.base !== want) throw new Error(`push base live: jobs ${JSON.stringify(stopped)} gave ${JSON.stringify(r)}`);
    }
  });
  await check(async () => {
    // Nothing but untested runs: no base, and the reads are bounded.
    const history = Array.from({ length: PUSH_BASE_JOB_READS + 5 }, (_, i) => (i + 16).toString(16).padStart(40, '0'));
    let reads = 0;
    const got = await resolvePushBase({
      history,
      runs: history.slice(1).map((sha, i) => ({ ...basePush(1, 'failure'), id: i + 1, head_sha: sha })),
      readJobs: async () => {
        reads += 1;
        return [];
      },
    });
    if (got.base !== '' || reads !== PUSH_BASE_JOB_READS) throw new Error(`push base: ${reads} read(s) of untested runs gave ${JSON.stringify(got)}`);
  });
  await check(() => {
    // The CLI: with no token it answers NO BASE, exits 0 and writes the outputs.
    const self = fileURLToPath(import.meta.url);
    const out = join(mkdtempSync(join(tmpdir(), 'push-base-')), 'out');
    const env = { ...process.env, GITHUB_TOKEN: '', GITHUB_REPOSITORY: 'o/r', GITHUB_OUTPUT: out, GITHUB_STEP_SUMMARY: '' };
    const res = spawnSync(process.execPath, [self, '--push-base', '--after', BP[0]], { encoding: 'utf8', env });
    const written = existsSync(out) ? readFileSync(out, 'utf8') : '';
    if (res.status !== 0 || !res.stdout.includes('NO BASE') || !written.startsWith('base=\n')) {
      throw new Error(`push base cli: exit ${res.status}, stdout ${JSON.stringify(res.stdout)}, outputs ${JSON.stringify(written)}`);
    }
  });
  // -- The ci.yml wiring. The checked-in file first, then each reader cut.
  await check(() => {
    const findings = pushBaseWiring(ciYml);
    if (findings.length > 0) throw new Error(`push base wiring: the checked-in ci.yml: ${findings.join(' | ')}`);
  });
  await check(() => {
    // ⭐ The spelling that skips a commit: any reader back on the previous push.
    const cut = ciYml.replace(PUSH_BASE_SHARD_ENV, '          OS_SHARD_PUSH_BEFORE_SHA: ${{ github.event.before }}');
    if (cut === ciYml) throw new Error('push base wiring: the shard env anchor did not match, so this case tests nothing');
    const findings = pushBaseWiring(cut);
    if (!findings.some((f) => f.includes('reads `github.event.before`')) || !findings.some((f) => f.includes('1 Test Core step(s)'))) {
      throw new Error(`push base wiring: a shard back on event.before gave ${JSON.stringify(findings)}`);
    }
  });
  await check(() => {
    for (const want of PUSH_BASE_READERS) {
      const cut = ciYml.replace(`${want}\n`, '');
      if (cut === ciYml) throw new Error(`push base wiring: the anchor did not match, so this case tests nothing: ${want}`);
      const findings = pushBaseWiring(cut);
      if (findings.length !== 1 || !findings[0].includes(want.trim())) throw new Error(`push base wiring: ci.yml without '${want.trim()}' gave ${JSON.stringify(findings)}`);
    }
  });
  await check(() => {
    // Each of the two jobs, without its resolver step's command.
    const step = '        run: node scripts/ci/scheduled-full-run.mjs --push-base --after "$OS_PUSH_AFTER"\n';
    if (ciYml.split(step).length !== 3) throw new Error('push base wiring: ci.yml does not run the resolver in exactly two jobs');
    const first = ciYml.replace(step, '');
    const second = ciYml.slice(0, ciYml.lastIndexOf(step)) + ciYml.slice(ciYml.lastIndexOf(step) + step.length);
    if (!pushBaseWiring(first).some((f) => f.includes(`job \`${QUEUE_VERDICT_JOB}\` never runs`))) throw new Error('push base wiring: a probe job with no resolver passed');
    if (!pushBaseWiring(second).some((f) => f.includes('job `filter` never runs'))) throw new Error('push base wiring: a filter job with no resolver passed');
  });

  // -- The floor. Evaluated before the verdict, so the success line can only be
  //    printed by a run in which the set of batteries that registered EQUALS
  //    the set declared.
  const floorFailures = [];
  const declared = Object.keys(SELF_TEST_BATTERIES);
  if (declared.length < SELF_TEST_BATTERY_FLOOR) {
    floorFailures.push(
      `SELF_TEST_BATTERIES declares ${declared.length} batteries, below the pinned ${SELF_TEST_BATTERY_FLOOR}.`
    );
  }
  for (const [name, count] of batterySeen) {
    if (declared.includes(name)) continue;
    floorFailures.push(`battery "${name}" registered ${count} case(s) but is not declared.`);
  }
  for (const name of declared) {
    const count = batterySeen.get(name) ?? 0;
    if (count >= SELF_TEST_BATTERIES[name]) continue;
    floorFailures.push(
      count === 0
        ? `battery "${name}" DID NOT RUN -- 0 cases registered, ${SELF_TEST_BATTERIES[name]} pinned.`
        : `battery "${name}" registered ${count} case(s), below its pinned floor of ${SELF_TEST_BATTERIES[name]}.`
    );
  }
  if (floorFailures.length > 0) {
    throw new Error(
      `scheduled-full-run self-test floor (${floorFailures.length} breach(es)):\n` +
        floorFailures.map((f) => `  - ${f}`).join('\n') +
        '\n  A battery at or below its floor means cases STOPPED RUNNING -- the battery is the bug, ' +
        'not the number.'
    );
  }

  console.log('scheduled-full-run: self-test OK');
  return SELF_TEST_VERDICT;
}

function checkConcurrency() {
  let bad = 0;
  for (const file of WATCHED_WORKFLOWS) {
    const text = readFileSync(file, 'utf8');
    const verdict = concurrencyVerdict(readConcurrencyGroup(text), { workflow: file, cancelExpression: readCancelInProgress(text) });
    if (file.endsWith('/ci.yml')) {
      for (const finding of pushBaseWiring(text)) {
        verdict.ok = false;
        verdict.findings.push(finding);
      }
    }
    if (verdict.ok) {
      console.log(
        `scheduled-full-run: ${file} OK -- every first push attempt shares '${verdict.groups.push}', a re-run keys on its ` +
          `commit ('${verdict.groups.rerun}') and schedule runs in '${verdict.groups.schedule}'.`
      );
      continue;
    }
    bad += 1;
    for (const finding of verdict.findings) console.error(`scheduled-full-run: ${file}: ${finding}`);
  }
  if (bad > 0) {
    console.error(
      `scheduled-full-run: ${bad} workflow file(s) carry a concurrency key or a push diff base that leaves a ` +
        'commit on main untested: the scheduled full run is the only thing testing the whole workspace on main ' +
        'since push went affected-only, and a push run is the only test of the merges since the last one, so ' +
        'this is a coverage refusal, not a style one.'
    );
    process.exit(1);
  }
}

async function main() {
  const argv = process.argv.slice(2);

  if (argv.includes('--self-test')) {
    if ((await selfTest()) !== SELF_TEST_VERDICT) {
      console.error(
        '\nx scheduled-full-run self-test: selfTest() returned without reaching its verdict,\n' +
          'so no success line was printed. Exiting 0 here would report a self-test that never\n' +
          'finished as a self-test that passed.\n'
      );
      process.exit(1);
    }
    return;
  }

  if (argv.includes('--check-concurrency')) {
    checkConcurrency();
    return;
  }

  if (argv.includes('--release-gate')) {
    await releaseGate(argv);
    return;
  }

  if (argv.includes('--snapshot-commit')) {
    await snapshotCommit(argv);
    return;
  }

  if (argv.includes('--queue-verdict')) {
    await queueVerdictCli(argv);
    return;
  }

  if (argv.includes('--push-base')) {
    await pushBaseCli(argv);
    return;
  }

  console.error(
    'usage: scheduled-full-run.mjs --check-concurrency\n' +
      '       scheduled-full-run.mjs --release-gate --release-commit <sha> [--require-distance-zero] [--json]\n' +
      '       scheduled-full-run.mjs --snapshot-commit --from <sha> [--json]\n' +
      '       scheduled-full-run.mjs --queue-verdict --before <sha> --after <sha>\n' +
      '       scheduled-full-run.mjs --push-base --after <sha>\n' +
      '       scheduled-full-run.mjs --self-test'
  );
  process.exit(1);
}

// Exports bindings, so an import for those exports alone must run nothing.
if (isEntrypoint(import.meta.url)) {
  await main();
}
