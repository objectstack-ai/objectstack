#!/usr/bin/env node
// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.
//
// check-merge-queue-triage-outcome -- run the SHIPPED merge-queue-triage script
// under doubles, against REAL captured failure logs, and hold its outcomes to
// contract.
//
//   node scripts/check-merge-queue-triage-outcome.mjs             # judge the shipped script
//   node scripts/check-merge-queue-triage-outcome.mjs --self-test # prove the battery can go red
//   node scripts/check-merge-queue-triage-outcome.mjs --list      # the scenario table
//
// ## Why this file exists (#10128)
//
// `.github/workflows/merge-queue-triage.yml` carries ~450 lines of inline
// `actions/github-script`, and it only ever runs on a RED merge_group build --
// a condition nobody can produce on demand and nobody wants to. Its two 2026-08-20
// limbs are exactly the kind that rot unnoticed:
//
//   limb (1) prints the failure REASON line beside the FAIL line. Green-on-a-
//     clean-corpus proves nothing about it, because the corpus that matters is
//     a log of a failure that already happened.
//   limb (2) files ONE anchor issue when the same failing test file has ejected
//     >= 2 DISTINCT pull requests in 24 h, and REFRESHES it rather than filing a
//     second one. Idempotency is a property of the PAIR of runs, and the second
//     run is the one nobody tests. Its lookup is keyed on the FILE KEY, never on
//     a triage-state label: the first shipped version selected `open` +
//     `finding`, so the moment an anchor was graded -- `finding` comes off, that
//     is what first-touch grading means -- the workflow stopped seeing it and
//     filed a fresh one on the next ejection (five anchors for one test file in
//     3 h 43 m). A2 pins the un-graded pair; A14-A17 pin the graded and closed
//     ones, and the `listForRepo` double honours `state` and `labels` so they
//     can tell the two lookups apart at all.
//
//   limb (3) names the CLASS of a red -- `infra:no-runner` when every red is
//     explained by jobs that never got a runner (read from the job RECORD and
//     the check-run annotation, never from log text), `failure` otherwise --
//     and states a re-queue budget of ONE per PR head, carried by a per-head
//     marker that the NEXT red on that head must find. Like limb (2), the
//     property lives in the pair of runs (N3 drives it as one), and the real
//     2026-10-05 job records are the input (N1, N2). The act itself is not
//     wired -- the workflow holds no credential that can enqueue -- so an
//     enqueue call is unmodelled here on purpose (M28).
//
//   limb (4) (ruling record 7465337021) writes ONE class marker per comment --
//     `infra:no-runner` (limb (3)'s own marker, unchanged), `unrelated` or
//     `failure` -- naming the pull HEAD, and decides `unrelated` from the job
//     record: turbo's own `command (DIR) ... exited (N)` check-run annotation
//     places each failing job's package, and the pull's file list must leave
//     every such directory untouched. U1 is the real 2026-12-05 ejection of
//     #39796 (run 47523955190) with the pull's real 39 files; U2-U16 are the
//     ways it must NOT read unrelated (touched, mixed, unplaceable, the root,
//     an unexplained cancel, not knowing the files or the head, a rename, an
//     aggregate of another family, a record at GitHub's annotation caps, a
//     DIR spanning a line break). U14 is the cap's control: one below it
//     still reads unrelated. `CLASS_MARK` is the reader regex the
//     workflow header documents, and battery 6 holds the header to it.
//
//   limb (5) (#43323) counts a file that passed on the queue's one retry as a
//     sighting that ejected nobody. Its group can LAND, so every later group's
//     base chain reaches its head: A19 holds that such a sighting is never a
//     stack source, A20 that the same pull's real ejection still is, and A21
//     that the lines the retry prints for a second Playwright failure give this
//     job the key the retry's own record used. The marker and those lines come
//     from the shipped `scripts/ci/queue-flake-retry.mjs`, never from a copy.
//
// So the subject here is the shipped bytes, driven twice where it matters, with
// real logs on the input side and a full call ledger on the output side.
//
// ## The method: the shipped bytes, never a copy
//
// The script is read out of the YAML with a real parser (`jobs -> triage ->
// steps[github-script] -> with.script`) and executed the way the action
// executes it:
//
//     new AsyncFunction('github', 'context', 'core', ..., source)
//
// A copy pasted into this file would be a test of the copy. Every failure to
// extract is a FAILURE rather than a skip (#4690): a renamed workflow, a moved
// job, a second github-script step, an empty `script:` -- each exits non-zero,
// because a harness that could not find its subject has verified nothing.
// Assertion C0 is the compile itself: github-script builds the whole block as
// one AsyncFunction body, and the sibling closer harness records a real
// 2026-08-02 run where that is what failed.
//
// ## The corpus, and where every byte of it came from
//
// `scripts/fixtures/merge-queue-triage/` holds three log files, plus the three
// limb (3) job-record captures its README describes. None is invented, and
// each states which half of the argument it carries:
//
//   plugin-dev-timeout.job-log.txt / plugin-dev-assertion.job-log.txt
//     Real vitest 4.1.10 output, captured in this repo on 2026-08-20 by running
//     the incident's OWN file --
//     `packages/plugins/plugin-dev/src/dev-plugin-security-enforcement-warning.test.ts`
//     at its pre-#10120 revision (7552e03375) -- against an unbuilt dependency
//     closure. That is the exact condition #10112 measured, and it reproduces
//     the assertion form verbatim (`start() published the service: expected
//     false to be true`). The timeout form is the same file and the same
//     command with `--testTimeout=1`, which produces vitest's real
//     `Error: Test timed out in 1ms.` line.
//
//     The pair is the whole point of limb (1): their FAIL lines are BYTE-
//     IDENTICAL and their reason lines are opposite diagnoses. Scenario E3
//     asserts that identity rather than describing it, so the fixtures cannot
//     drift into two obviously-different logs and leave the claim unproven.
//
//   incident-32333709633-published-excerpt.job-log.txt
//     Verbatim from the triage comment the bot POSTED on PR #10008 for queue
//     build 32333709633 (comment 5351634659), read back through the API. This
//     is what a human actually saw on 2026-08-20, and scenario E4 pins the two
//     defects visible in it: no reason line anywhere, and four of its seven
//     lines are `stdout | ...` noise admitted only by the multiplication sign
//     inside a test TITLE (`(#7986 x #7799/#8022)`) -- budget spent on nothing
//     while the deciding line was absent.
//
// Two properties of the fixtures are the harness's doing and are declared
// rather than hidden: the ESC byte is stored in its ESCAPE SPELLING (a raw 0x1b
// in a repo file is a `check:nul-bytes` failure) and materialised here, and the
// two vitest captures are prefixed with a synthetic runner timestamp by
// `asJobLog()` so the shipped script's timestamp-stripping path is exercised.
// The CONTENT lines are untouched.
//
// ## Nothing here touches the live repo
//
// There is no network in this file. `github` is a Proxy over hand-written
// stubs; an API the harness does not model is RECORDED and thrown, and `judge`
// fails the scenario on that record regardless of what the scenario's own
// assertions say -- the sibling closer harness measured why: an unstubbed
// method throws INSIDE the script's own `try` and is absorbed by whichever
// degradation branch is nearest, leaving a green assertion about a path the
// script no longer takes. That guard is also the enforcement of this
// workflow's stated boundary: if the script ever grows a call that re-queues,
// labels, or dispatches anything, no scenario has to anticipate it -- the
// unmodelled access fails the battery by itself.
//
// ## The self-test, and why it is not optional
//
// A battery over a script that is already correct is green on day one and green
// forever, including the day someone deletes what it guards. `--self-test`
// mutates the extracted source -- drop the reason lookahead, restore the
// anywhere-matching cross mark, let a FAIL borrow the next FAIL's reason, count
// runs instead of distinct PRs, aggregate over keys this run never hit, always
// create instead of refreshing, drop the sighting markers, drop each anti-no-op
// announcement, create an anchor without having established one does not exist,
// revert the anchor lookup to the `open` + `finding` selection that made a
// GRADED anchor invisible, stop recognising a closed-as-duplicate chain, drop
// the link a regression anchor owes the anchor it regressed from, stop the
// stack walk at its first hop so a green group between two victims splits
// their stack again, and move the redelivery guard below the aggregation --
// and requires the
// battery to go RED for each, naming the scenario it expects. Each mutation
// also asserts its own anchor was PRESENT before substituting: a mutation that
// silently matched nothing would leave the battery green and read exactly like
// a passing self-test.

import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { requireDependency } from './import-prerequisite.mjs';
const { isMap, isSeq, parseDocument } = await requireDependency('yaml', () => import('yaml'), import.meta.url);
import { isEntrypoint } from './invoked-as.mjs';
import { failLines, sightingMarker } from './ci/queue-flake-retry.mjs';

// ── The self-test's own battery roster and floor (#13489) ──────────────────
//
// `failures.length === 0` used to be this self-test's ONLY success condition, so
// "every case held" and "the cases never ran" printed the same line. Closed the
// way PR #13487 validated on check-doc-authoring: what is pinned is the
// registered NAMES, not a number. Every section opens with `battery('<name>')`,
// every assertion is attributed to the battery most recently opened, and the
// floor requires the OPENED set to equal the DECLARED set with each battery at
// or above its own count.
//
// ⛔ A pinned TOTAL is not the repair: a battery dropping from 9 cases to 3
// keeps a total "right" the moment a sibling grows.
//
// The counts are a FLOOR, not an equality — adding cases is ordinary work and
// must not red. A battery BELOW its floor means cases stopped running; the
// remedy is to find what stopped registering.
const SELF_TEST_BATTERIES = Object.freeze({
  '1. The unmutated shipped script must be green -- otherwise every red below': 1,
  '2. Every mutation must be REACHED and must turn the battery red, in the': 8,
  'The dual. A scenario named here must survive the mutation untouched': 106,
  '3. A script that does not compile is caught before any scenario runs.': 1,
  '4. Missing input is a failure, never a pass (#4690).': 1,
  '5. The corpus is the evidence. A fixture that quietly vanished would leave': 12,
  '6. Wiring. A check nobody runs is the #4449 shape this repo keeps paying for.': 4,
});

// DELETING an entry silences that battery's floor exactly as effectively as
// zeroing it, so the roster's own size is pinned too.
const SELF_TEST_BATTERY_FLOOR = 7;

// The key an assertion is filed under when no battery is open. It is not a
// declared battery, so it reds by the same set difference rather than silently
// inflating whichever battery happened to run last.
const UNATTRIBUTED_BATTERY = '(no battery open)';

const WORKFLOW = '.github/workflows/merge-queue-triage.yml';
const JOB = 'triage';
const SELF = 'scripts/check-merge-queue-triage-outcome.mjs';
const FIXTURES = 'scripts/fixtures/merge-queue-triage';
const THIS_REPO = { owner: 'objectstack-ai', repo: 'objectstack' };
const WORKFLOW_ID = 4859;

const AsyncFunction = Object.getPrototypeOf(async function () {}).constructor;

function repoRoot() {
  return execFileSync('git', ['rev-parse', '--show-toplevel'], { encoding: 'utf8' }).trim();
}

// ── Extraction ──────────────────────────────────────────────────────────────

/**
 * The inline github-script source, read out of the shipped workflow.
 *
 * @param {string} root repository root
 * @returns {{ source: string|null, problems: string[] }}
 */
export function extractScript(root) {
  const problems = [];
  const path = join(root, WORKFLOW);
  if (!existsSync(path)) {
    problems.push(`${WORKFLOW} does not exist -- nothing was extracted, so nothing was verified.`);
    return { source: null, problems };
  }
  const doc = parseDocument(readFileSync(path, 'utf8'));
  if (doc.errors.length > 0) {
    problems.push(`${WORKFLOW}: YAML parse error -- ${doc.errors[0].message}`);
    return { source: null, problems };
  }
  const steps = doc.getIn(['jobs', JOB, 'steps']);
  if (!isSeq(steps)) {
    problems.push(`${WORKFLOW}: job \`${JOB}\` has no \`steps:\` sequence -- the subject of this check is gone.`);
    return { source: null, problems };
  }
  const scripted = steps.items.filter((step) => {
    if (!isMap(step)) return false;
    return String(step.get('uses') ?? '').startsWith('actions/github-script@');
  });
  if (scripted.length !== 1) {
    problems.push(
      `${WORKFLOW}: expected exactly one \`actions/github-script@*\` step in \`${JOB}\`, found ${scripted.length}. ` +
        'This harness drives one script; a second one would be unverified while this still reported OK.',
    );
    return { source: null, problems };
  }
  const source = scripted[0].getIn(['with', 'script']);
  if (typeof source !== 'string' || source.trim() === '') {
    problems.push(`${WORKFLOW}: the github-script step has no non-empty \`with.script\` -- nothing to run.`);
    return { source: null, problems };
  }
  return { source, problems };
}

/**
 * The job's declared `permissions:`. Limb (2) writes an issue, and a workflow
 * that files issues without `issues: write` fails at RUN TIME, on a red queue
 * build, where nobody is watching -- so the grant is pinned next to the code
 * that needs it.
 */
export function extractPermissions(root) {
  const doc = parseDocument(readFileSync(join(root, WORKFLOW), 'utf8'));
  const perms = doc.getIn(['jobs', JOB, 'permissions']);
  return isMap(perms) ? Object.fromEntries(perms.items.map((p) => [String(p.key), String(p.value)])) : {};
}

// ── Corpus ──────────────────────────────────────────────────────────────────

const ESC = String.fromCharCode(27);

/** Read a fixture and materialise the ESC byte its stored form spells out. */
function fixture(root, name) {
  const path = join(root, FIXTURES, name);
  if (!existsSync(path)) throw new Error(`${SELF}: fixture ${FIXTURES}/${name} is missing -- the corpus is the evidence, so this is a failure, not a skip.`);
  return readFileSync(path, 'utf8').split('\\u001b').join(ESC);
}

/**
 * A trimmed REAL job-record capture -- `listJobsForWorkflowRun` for one queue
 * build, cut down to the fields the shipped script reads (README: provenance).
 */
function jobsFixture(root, runId) {
  return JSON.parse(fixture(root, `run-${runId}.jobs.json`)).jobs;
}

/**
 * Wrap captured tool output in the runner's line prefix.
 *
 * GitHub Actions stamps every job-log line with an ISO timestamp, and the
 * shipped script strips it. The captures are real vitest output taken outside
 * Actions, so the prefix is added HERE -- declared, uniform, and applied to
 * nothing but the line start.
 */
function asJobLog(text) {
  return text.split('\n').map((l) => `2026-08-20T05:01:00.7629588Z ${l}`).join('\n');
}

// ── Doubles ─────────────────────────────────────────────────────────────────

/** An octokit-shaped rejection: `status` is what the script's `describe` reads. */
function httpError(status, message) {
  return Object.assign(new Error(message), { status });
}

const MODELLED_ISSUE_METHODS = new Set([
  'listComments', 'createComment', 'listCommentsForRepo', 'listForRepo', 'create', 'update',
  'addLabels',
]);
const MODELLED_ACTION_METHODS = new Set(['listJobsForWorkflowRun', 'listWorkflowRunsForRepo']);
// Limbs (3) and (4) read -- and ONLY read -- these. ⛔ An enqueue / auto-merge
// mutation is deliberately NOT modelled: the workflow holds no credential that
// can perform one, so a call to it fails the battery as an unmodelled access.
const MODELLED_PULL_METHODS = new Set(['get', 'listFiles']);
const MODELLED_CHECK_METHODS = new Set(['listAnnotations']);

/**
 * `github` / `context` / `core` doubles plus a full call ledger.
 *
 * Every field of `world` is a fact the script can read; every entry of `calls`
 * is a write it made. Scenarios are written against both, because "did not do
 * the wrong thing" is as load-bearing here as "did the right thing" -- the
 * workflow's declared boundary is that it names and aggregates and DECIDES
 * NOTHING.
 */
function makeDoubles(world) {
  const w = {
    runId: 90000001,
    prNumber: 10008,
    workflowId: WORKFLOW_ID,
    headBranch: `gh-readonly-queue/main/pr-10008-${'a'.repeat(40)}`,
    // The queue HEAD this build produced. The branch name's suffix is the queue
    // BASE, and the PAIR is what limb ② compares to tell an independent hit from
    // a speculative-stack inheritance — so a world carrying only one of the two
    // could exercise nothing but the "cannot tell" path.
    headSha: 'f'.repeat(40),
    jobs: [],
    logs: {},
    logErrors: {},
    prComments: [],
    prCommentsError: null,
    repoComments: [],
    repoCommentPages: null,
    repoCommentsError: null,
    // The repo's issue store as `listForRepo` sees it. NOT "open issues": the
    // anchor lookup reads CLOSED anchors too (closed-as-duplicate and
    // closed-as-resolved are different answers), so each entry may carry
    // `state`, `state_reason` and `labels`; the double defaults them to an
    // un-labelled open issue.
    repoIssues: [],
    repoIssuePages: null,
    listIssuesError: null,
    createIssueError: null,
    updateIssueError: null,
    addLabelsError: null,
    queueRuns: [],
    prCommentPostError: null,
    // Limb (3): the PR's current head (what the re-queue budget is keyed on)
    // and the check-run annotations, keyed by check-run id.
    prHeadSha: 'c'.repeat(40),
    prGetError: null,
    // Limb (4): the pull's file list as `pulls.listFiles` returns it, and the
    // `changed_files` count `pulls.get` reports beside it (defaults to the
    // list's length; a larger number is how a truncated listing is modelled).
    prFiles: [],
    prChangedFiles: null,
    prFilesError: null,
    annotations: {},
    annotationErrors: {},
    ...world,
  };

  const calls = {
    listComments: [], listCommentsForRepo: [], listForRepo: [],
    createComment: [], issueCreate: [], issueUpdate: [], addLabels: [], logs: [],
    pullsGet: [], listAnnotations: [], pullsListFiles: [],
  };
  const log = { info: [], warning: [], failed: [], summary: [] };
  const unstubbedCalls = [];
  let summaryBuffer = [];

  const issuesApi = {
    async listComments({ issue_number: n }) {
      calls.listComments.push(n);
      if (w.prCommentsError) throw w.prCommentsError;
      return { data: w.prComments.map((body) => ({ body })) };
    },
    async createComment({ issue_number: n, body }) {
      calls.createComment.push({ issue_number: n, body });
      if (w.prCommentPostError) throw w.prCommentPostError;
      return { data: { id: 1 } };
    },
    async listCommentsForRepo({ page = 1, per_page: perPage = 100, since }) {
      calls.listCommentsForRepo.push({ page, perPage, since });
      if (w.repoCommentsError) throw w.repoCommentsError;
      // `repoCommentPages` forces the truncation case: every page comes back
      // full, so the script can never reach the end of the window.
      if (w.repoCommentPages !== null) {
        return { data: Array.from({ length: perPage }, () => ({ body: w.repoComments[0] ?? '' })) };
      }
      return { data: page === 1 ? w.repoComments.map((body) => ({ body })) : [] };
    },
    async listForRepo({ page = 1, per_page: perPage = 100, state = 'open', labels }) {
      calls.listForRepo.push({ page, perPage, state, labels });
      if (w.listIssuesError) throw w.listIssuesError;
      // The truncation simulation is deliberately BLIND to the filters: what it
      // models is a repo whose issue list never ends. A filter-aware version
      // would hand back a short page and stop being a truncation at all.
      if (w.repoIssuePages !== null) {
        return { data: Array.from({ length: perPage }, (_, i) => ({ number: 900000 + i, title: 'unrelated finding', body: 'nothing', state: 'open', labels: ['finding'] })) };
      }
      // `state` and `labels` are HONOURED. A double that ignored them would let
      // a lookup keyed on `open` + `finding` satisfy a scenario about a GRADED
      // anchor -- which is the exact defect these scenarios exist to catch, so
      // ignoring the filters here would make every one of them unfalsifiable.
      const wanted = String(labels ?? '').split(',').map((x) => x.trim()).filter(Boolean);
      const namesOf = (i) => (i.labels ?? []).map((x) => (typeof x === 'string' ? x : x?.name));
      const matched = w.repoIssues
        .map((i) => ({ state: 'open', state_reason: null, labels: [], ...i }))
        .filter((i) => (state === 'all' || i.state === state) && wanted.every((l) => namesOf(i).includes(l)));
      return { data: page === 1 ? matched : [] };
    },
    async addLabels({ issue_number: n, labels }) {
      calls.addLabels.push({ issue_number: n, labels });
      if (w.addLabelsError) throw w.addLabelsError;
      return { data: [] };
    },
    async create({ title, body, labels }) {
      if (w.createIssueError) throw w.createIssueError;
      const number = 20000 + calls.issueCreate.length;
      calls.issueCreate.push({ number, title, body, labels });
      return { data: { number, title, body } };
    },
    async update({ issue_number: n, body }) {
      if (w.updateIssueError) throw w.updateIssueError;
      calls.issueUpdate.push({ issue_number: n, body });
      return { data: {} };
    },
  };

  const pullsApi = {
    async get({ pull_number: n }) {
      calls.pullsGet.push(n);
      if (w.prGetError) throw w.prGetError;
      return { data: { number: n, head: { sha: w.prHeadSha }, changed_files: w.prChangedFiles ?? w.prFiles.length } };
    },
    async listFiles({ pull_number: n }) {
      calls.pullsListFiles.push(n);
      if (w.prFilesError) throw w.prFilesError;
      return { data: w.prFiles };
    },
  };

  const checksApi = {
    // ONE page, as the endpoint serves it: `per_page` defaults to 30 there,
    // so a call that stops asking for a full page sees fewer annotations
    // than the record holds (M42).
    async listAnnotations({ check_run_id: id, per_page: perPage = 30 }) {
      calls.listAnnotations.push(id);
      const err = w.annotationErrors[id];
      if (err) throw err;
      return { data: (w.annotations[id] ?? []).slice(0, perPage) };
    },
  };

  const actionsApi = {
    async listJobsForWorkflowRun() { return { data: w.jobs }; },
    async listWorkflowRunsForRepo() { return { data: w.queueRuns }; },
  };

  // An unmodelled API call must be LOUD, and a throw alone is not loud enough:
  // every call in the script sits inside a `try`, so a `TypeError` from an
  // unstubbed method is caught and absorbed into whichever degradation that
  // `catch` implements -- leaving the battery green over a behaviour it never
  // exercised. So the access is RECORDED as well as thrown, and `judge` fails
  // the scenario on the record.
  const guard = (impl, path, allowed) =>
    new Proxy(impl, {
      get(t, prop, receiver) {
        if (typeof prop === 'string' && !allowed.has(prop)) {
          unstubbedCalls.push(`${path}.${prop}`);
          throw new Error(
            `${SELF}: the shipped script now uses \`${path}.${prop}\`, which this harness does not ` +
              'stub. Model it here rather than letting a scenario absorb it.',
          );
        }
        return Reflect.get(t, prop, receiver);
      },
    });

  const rest = guard(
    {
      issues: guard(issuesApi, 'github.rest.issues', MODELLED_ISSUE_METHODS),
      actions: guard(actionsApi, 'github.rest.actions', MODELLED_ACTION_METHODS),
      pulls: guard(pullsApi, 'github.rest.pulls', MODELLED_PULL_METHODS),
      checks: guard(checksApi, 'github.rest.checks', MODELLED_CHECK_METHODS),
    },
    'github.rest',
    new Set(['issues', 'actions', 'pulls', 'checks']),
  );

  const github = guard(
    {
      rest,
      async paginate(fn, params) { return (await fn(params)).data; },
      async request(route, params) {
        calls.logs.push(params.job_id);
        if (!/\/logs$/.test(route)) {
          unstubbedCalls.push(`github.request(${route})`);
          throw new Error(`${SELF}: unmodelled request route ${route}`);
        }
        const err = w.logErrors[params.job_id];
        if (err) throw err;
        return { data: w.logs[params.job_id] ?? '' };
      },
    },
    'github',
    new Set(['rest', 'paginate', 'request']),
  );

  const summary = {
    addRaw(text) { summaryBuffer.push(text); return summary; },
    async write() { log.summary.push(summaryBuffer.join('')); summaryBuffer = []; return summary; },
  };

  const core = {
    info: (m) => log.info.push(String(m)),
    warning: (m, props) => log.warning.push({ message: String(m), props: props ?? null }),
    setFailed: (m) => log.failed.push(String(m)),
    summary,
  };

  const context = {
    repo: { ...THIS_REPO },
    payload: {
      workflow_run: {
        id: w.runId,
        workflow_id: w.workflowId,
        head_branch: w.headBranch,
        head_sha: w.headSha,
        html_url: `https://github.com/objectstack-ai/objectstack/actions/runs/${w.runId}`,
      },
    },
  };

  return { github, context, core, calls, log, unstubbedCalls, world: w };
}

/** Anything github-script hands the script that this harness does not model. */
function unstubbed(name, sink) {
  return new Proxy({}, {
    get(_t, prop) {
      sink.push(typeof prop === 'string' ? `${name}.${prop}` : name);
      throw new Error(
        `${SELF}: the shipped script now uses \`${name}\`, which this harness does not stub. ` +
          'Model it here rather than deleting the assertion that found it.',
      );
    },
  });
}

/** Run the script exactly as `actions/github-script` does. */
async function runScript(source, world) {
  const doubles = makeDoubles(world);
  const args = {
    github: doubles.github,
    context: doubles.context,
    core: doubles.core,
    exec: unstubbed('exec', doubles.unstubbedCalls),
    glob: unstubbed('glob', doubles.unstubbedCalls),
    io: unstubbed('io', doubles.unstubbedCalls),
    fetch: unstubbed('fetch', doubles.unstubbedCalls),
    require: createRequire(import.meta.url),
    __original_require__: createRequire(import.meta.url),
  };
  const fn = new AsyncFunction(...Object.keys(args), source);
  let threw = null;
  try {
    await fn(...Object.values(args));
  } catch (err) {
    threw = err;
  }
  return { ...doubles, threw };
}

// ── World builders ──────────────────────────────────────────────────────────

const KEY_A = 'src/dev-plugin-security-enforcement-warning.test.ts';
const KEY_B = 'src/webhook-secret-at-rest.test.ts';

const shardJob = (id, name = 'Test Core (3/3)') => ({
  id,
  name,
  html_url: `https://github.com/objectstack-ai/objectstack/actions/runs/1/job/${id}`,
  conclusion: 'failure',
  steps: [{ name: "Run this shard's tests", conclusion: 'failure' }],
});

/** The comment body a previous ejection left behind, as the ledger reads it. */
const sightingComment = (key, pr, runId) =>
  `### merge queue build failed\n<!-- merge-queue-triage:${runId} -->\n<!-- queue-signature:${key}|pr=${pr}|run=${runId} -->`;

/** The comment a pass on retry left on the file's anchor (limb (5)), with the marker the retry script writes. */
const retriedComment = (key, pr, runId) => `Passed on retry\n${sightingMarker(key, pr, runId)}`;

/**
 * A merge_group run as `listWorkflowRunsForRepo` returns it.
 *
 * `base` is the sha the queue branch NAME carries (the commit this build was
 * stacked on); `head` is the commit the build actually produced. Limb ②'s stack
 * test walks `base === head` from a victim's base, through any indexed run, to
 * another victim's head, so a fixture that let these two default to the same
 * shape could not tell the test from a tautology.
 */
const queueRun = (id, pr, base, head, conclusion = 'failure') => ({
  id,
  workflow_id: WORKFLOW_ID,
  conclusion,
  head_branch: `gh-readonly-queue/main/pr-${pr}-${base}`,
  head_sha: head,
});

/**
 * The 2026-08-27 incident's three queue builds, as the card that filed this
 * work recorded them.
 *
 * The shas are the incident's OWN abbreviations right-padded to 40 hex — the
 * source table abbreviates, so the full commits are not recoverable from it and
 * inventing look-alike full shas would misrepresent the record. What is
 * reproduced faithfully is the SHAPE that matters: `pr-12851`'s base IS
 * `pr-12843`'s head, and `pr-12855`'s base IS `pr-12851`'s head.
 */
const pad = (short) => short.padEnd(40, '0');
const INCIDENT = {
  mainTip: pad('b489d3c72'),   // main before the queue
  head12843: pad('e875b2f18'), // #12843's queue head — and #12851's base
  head12851: pad('e391b5fb14'),// #12851's queue head — and #12855's base
  head12855: pad('1a24e9778'),
};

/**
 * The #26247 anchor's chain, as the card that filed this work recorded it: one
 * deterministic break (#26064's queued commit) and a second victim (#26198)
 * stacked on it THROUGH two green, non-victim groups (#26158, #26210), whose
 * affected-only Test Core never selected the failing package.
 *
 * Same padding caveat as INCIDENT: the record abbreviates, so the four recorded
 * shas are right-padded, and the two the record does not carry (main before
 * the queue, #26198's own head) are declared synthetic.
 */
const CHAIN = {
  mainTip: pad('5c0ffee'),     // synthetic: main before the queue
  head26064: pad('17f21e8d'),  // #26064's victim head — and #26158's base
  head26158: pad('745c276b'),  // #26158's GREEN group head — and #26210's base
  head26210: pad('7122b0db'),  // #26210's GREEN group head — and #26198's base
  head26198: pad('d0d0cafe'),  // synthetic: #26198's own queue head
};

/**
 * Limb (5)'s queue. #101 passed on retry and LANDED, so its head is `main` for
 * the groups behind it; #102 landed on top without hitting the file; #103 and
 * #104 were then ejected, each built on #102's head and neither on the other.
 * Every sha is synthetic.
 */
const LANDED = {
  mainTip: '1'.repeat(40), head101: '2'.repeat(40), head102: '3'.repeat(40), head103: '4'.repeat(40), head104: '5'.repeat(40),
};
const LIVE_KEY = 'e2e/live/studio-editor.spec.ts';

/**
 * The anchor issue an earlier pair already produced.
 *
 * The defaults are what the FIXED workflow files: open, and carrying both the
 * triage-state label and the machine-owned identity label. `over` is how a
 * scenario says the anchor has since been GRADED (`finding` off, `priority:*`
 * on), closed as a duplicate, or closed on its own merits -- the three states
 * the lookup has to tell apart.
 */
const anchorIssue = (number, key, over = {}) => ({
  number,
  title: `Queue-flake anchor: ${key}`,
  body: `earlier body\n<!-- queue-signature-anchor:${key} -->`,
  state: 'open',
  state_reason: null,
  labels: ['finding', 'queue-flake-anchor'],
  ...over,
});

/** The one comment the script posted in `result`, or ''. */
const postedBody = (r) => r.calls.createComment[0]?.body ?? '';

/**
 * The fenced excerpt lines the comment carries, as an array.
 *
 * Read out of the code fences rather than grepped out of the whole body: the
 * comment's own explanatory prose names both `FAIL` and `AssertionError`, so a
 * grep would let the static text satisfy assertions about the EXTRACTION.
 */
const excerptLines = (r) => {
  const out = [];
  let inFence = false;
  for (const raw of postedBody(r).split('\n')) {
    const l = raw.trim();
    if (l === '```') { inFence = !inFence; continue; }
    if (inFence) out.push(l);
  }
  return out;
};

/**
 * The whole posted body, for assertions about the operative GUIDANCE PROSE
 * (the timeout-vs-assertion rule, its named exception, and the boundary
 * sentence) rather than the extracted excerpt.
 *
 * This deliberately does NOT go through `excerptLines`: that helper is
 * scoped to code-fence content precisely so the comment's own explanatory
 * prose -- which names both `FAIL` and `AssertionError` -- cannot satisfy an
 * assertion about the EXTRACTION (see its docblock). The guidance prose
 * lives outside every fence, so `excerptLines` cannot see it at all; going
 * through it here would silently pass on a body that shipped `excerptLines`
 * still finds the FAIL/reason pair, but with the guidance paragraph deleted.
 * The question this accessor answers is different and does not have that
 * failure mode: is the guidance text the workflow composes into every
 * comment actually present in what it posted?
 */
const guidanceProse = (r) => postedBody(r);

// ── Scenarios ───────────────────────────────────────────────────────────────

const REFUSED = httpError(503, 'No server is currently available to service your request.');

// Limb (3)'s readings, single-sourced so a scenario and a mutation cannot
// disagree about the spelling they look for.
const PR_HEAD = 'd'.repeat(40);
const INFRA_CLASS = '**分类：`infra:no-runner`**';
const FAILURE_CLASS = '**分类：`failure`**';
const VERDICT_ONCE = '重排判定：可以重排一次。';
const VERDICT_PERSON = '重排判定：交给人，不要再重排。';
const VERDICT_UNKNOWN = '重排判定：无法确认';

// Limb (4)'s readings. `CLASS_MARK` is the ONE regex the workflow header
// documents for readers; the wiring battery holds the header to it, so the
// spelling a scenario reads and the spelling a reader is told cannot drift.
const UNRELATED_CLASS = '**分类：`unrelated`**';
export const CLASS_MARK = /^<!-- merge-queue-(infra:no-runner|unrelated|failure)\|pr=(\d+)\|head=([0-9a-f]{40})\|run=(\d+) -->$/gm;
const classMarks = (body) => [...String(body).matchAll(CLASS_MARK)]
  .map((m) => ({ cls: m[1], pr: Number(m[2]), head: m[3], run: m[4] }));
const PR39796_HEAD = 'f17ce11712981c0148b33a42617c70a3c2cca658';
/** turbo's own failed-task annotation, as the real capture spells it, for a package DIR ('' = the root). */
const turboAnnotation = (dir) => ({
  path: '.github', annotation_level: 'failure', title: '',
  message: `command (/home/runner/work/objectstack/objectstack${dir ? `/${dir}` : ''}) /opt/hostedtoolcache/node/22.23.5/x64/bin/pnpm run test exited (1)`,
});

function scenarios(root) {
  const TIMEOUT_LOG = asJobLog(fixture(root, 'plugin-dev-timeout.job-log.txt'));
  const ASSERTION_LOG = asJobLog(fixture(root, 'plugin-dev-assertion.job-log.txt'));
  const PUBLISHED = fixture(root, 'incident-32333709633-published-excerpt.job-log.txt');

  // Two FAIL lines back to back, the first without a reason of its own. The
  // lookahead must NOT hand the second one's reason to the first.
  const BORROW_LOG = asJobLog([
    ' FAIL  src/orphan.test.ts > suite > a failure whose reason line never printed',
    ' FAIL  src/neighbour.test.ts > suite > the next failure, which does have one',
    'AssertionError: expected 1 to be 2 // Object.is equality',
  ].join('\n'));

  // The two timeout spellings vitest emits that the incident did not produce.
  // Synthetic, and labelled as such: the hook form is quoted verbatim in
  // plugin-dev's own file header (`Hook timed out in 10000ms`, four queue
  // ejections in one night), the teardown form is vitest's third timeout knob.
  const OTHER_TIMEOUTS_LOG = asJobLog([
    ' FAIL  src/hooked.test.ts > suite > a hook that outran its budget',
    'Error: Hook timed out in 10000ms.',
    ' FAIL  src/torn.test.ts > suite > a teardown that outran its budget',
    'Error: Teardown timed out in 10000ms.',
  ].join('\n'));

  const base = (over = {}) => ({
    jobs: [shardJob(111)],
    logs: { 111: TIMEOUT_LOG },
    ...over,
  });

  // Limb (3)'s world: the REAL queue build that ejected #21872 on 2026-10-05
  // with nothing failing -- its run id, its queue ref and its job records.
  // Only the PR head is synthetic (PR_HEAD, declared below): the budget is
  // keyed on it, and any fixed 40-hex value exercises the same comparison.
  // Limb (4)'s world: the REAL queue build that ejected #39796 on 2026-12-05
  // (a plugin-dev timeout), its real job records and check-run annotations,
  // and the pull's real 39-file list and head. Nothing here is synthetic.
  const RED_ANN = JSON.parse(fixture(root, 'run-47523955190.annotations.json'));
  // The runner's own step-exit line, verbatim from that record.
  const EXIT_1 = RED_ANN[145687017663].find((a) => a.message === 'Process completed with exit code 1.');
  // Nine real package directories, none of them under the pull's 39 files.
  const CAP_DIRS = [
    'packages/plugins/plugin-dev', 'packages/plugins/plugin-security', 'packages/plugins/plugin-auth',
    'packages/services/service-cache', 'packages/services/service-job', 'packages/qa/dogfood',
    'packages/formula', 'packages/runtime', 'packages/cli',
  ];
  const PR39796 = JSON.parse(fixture(root, 'pr-39796.files.json'));
  const redWorld = (over = {}) => ({
    runId: 47523955190,
    prNumber: 39796,
    headBranch: 'gh-readonly-queue/main/pr-39796-124f1e08239109e040006d7deec81125b32c33ed',
    headSha: '1a57461ead95ed5d0cb8135a9108d6732fb434e2',
    prHeadSha: PR39796.head_sha,
    jobs: jobsFixture(root, 47523955190),
    annotations: RED_ANN,
    prFiles: PR39796.files,
    logs: {},
    ...over,
  });

  const noRunnerWorld = (over = {}) => ({
    runId: 37374282440,
    prNumber: 21872,
    headBranch: 'gh-readonly-queue/main/pr-21872-cab639671528ef6f3a201e8995794378a4a28bfe',
    headSha: '33486923c015218b3e203c948122c6aaa7bd1667',
    prHeadSha: PR_HEAD,
    jobs: jobsFixture(root, 37374282440),
    logs: {},
    ...over,
  });

  return [
    // ── limb (1): the reason line ──────────────────────────────────────────
    {
      id: 'E1',
      name: 'a real TIMEOUT log: the excerpt names `Test timed out`, labelled',
      world: () => base(),
      check(r, t) {
        const lines = excerptLines(r);
        const prose = guidanceProse(r);
        return [
          t(lines.some((l) => l.includes(`FAIL  ${KEY_A}`)), 'the FAIL line is excerpted'),
          t(lines.some((l) => l.startsWith('↳ 失败原因:') && l.includes('Error: Test timed out in 1ms.')),
            `the reason line is excerpted and labelled, got: ${JSON.stringify(lines)}`),
          t(!lines.some((l) => l.includes('AssertionError')), 'no assertion is reported for a timeout log'),
          // ── operative guidance prose, read over the WHOLE posted body ──
          t(prose.includes('负载/时序') && prose.includes('真实的行为改变'),
            'the timeout-vs-assertion rule is present in the posted body: timeout -> load/timing, assertion -> real behaviour change'),
          t(prose.includes('实验自身的有效性前提') && prose.includes('时长、一个时间戳、一个耗时计数'),
            'the named exception is present in the posted body: an assertion about the experiment\'s own validity premise (a duration, a timestamp, an elapsed count) reads like a timeout'),
          t(prose.includes('后者由别处管'),
            'the boundary sentence is present in the posted body: this only changes how a red is read, not which tests may be re-queued'),
        ];
      },
    },
    {
      id: 'E2',
      name: 'a real ASSERTION log: the excerpt names the AssertionError, labelled',
      world: () => base({ logs: { 111: ASSERTION_LOG } }),
      check(r, t) {
        const lines = excerptLines(r);
        return [
          t(lines.some((l) => l.includes(`FAIL  ${KEY_A}`)), 'the FAIL line is excerpted'),
          t(lines.some((l) => l.startsWith('↳ 失败原因:')
            && l.includes('AssertionError: SecurityPlugin.init() ran: expected false to be true')),
            `the assertion is excerpted and labelled, got: ${JSON.stringify(lines)}`),
          t(!lines.some((l) => l.includes('timed out')), 'no timeout is reported for an assertion log'),
        ];
      },
    },
    {
      id: 'E3',
      name: 'the two real logs share IDENTICAL FAIL lines and differ ONLY in the reason',
      world: () => base(),
      rerun: () => base({ logs: { 111: ASSERTION_LOG } }),
      check(r, t, first) {
        const fails = (x) => excerptLines(x).filter((l) => l.startsWith('FAIL'));
        const reasons = (x) => excerptLines(x).filter((l) => l.startsWith('↳ 失败原因:'));
        const sharedFails = fails(first).filter((l) => fails(r).includes(l));
        return [
          t(sharedFails.length > 0,
            'the timeout run and the assertion run excerpt at least one identical FAIL line -- '
            + 'that identity is the defect limb (1) exists for, so the corpus must keep exhibiting it'),
          t(reasons(first).length > 0 && reasons(r).length > 0, 'both runs excerpt a reason'),
          t(reasons(first).every((l) => !reasons(r).includes(l)),
            'no reason line is shared between the two -- the reason is what separates them'),
        ];
      },
    },
    {
      id: 'E4',
      name: 'the excerpt the bot really published: no reason in it, and the x-noise is gone',
      world: () => base({ logs: { 111: PUBLISHED } }),
      check(r, t) {
        const lines = excerptLines(r);
        return [
          t(lines.filter((l) => l.startsWith('FAIL')).length === 3,
            `all three real FAIL lines survive, got ${lines.filter((l) => l.startsWith('FAIL')).length}`),
          t(!lines.some((l) => l.includes('stdout |')),
            'the four `stdout | ...` lines, admitted only by the multiplication sign inside a test '
            + `TITLE, are no longer excerpted, got: ${JSON.stringify(lines)}`),
          t(lines.filter((l) => l.startsWith('↳ 失败原因:')).every((l) => l.includes('没有可识别的原因行')),
            'the published excerpt is reported as carrying no reason line -- which is exactly what a '
            + 'reader had on 2026-08-20, and is why one was diagnosed wrongly'),
        ];
      },
    },
    {
      id: 'E5',
      name: 'a reason is never borrowed from the NEXT failure',
      world: () => base({ logs: { 111: BORROW_LOG } }),
      check(r, t) {
        const lines = excerptLines(r);
        const orphanIdx = lines.findIndex((l) => l.includes('src/orphan.test.ts'));
        return [
          t(orphanIdx >= 0, 'the reasonless FAIL line is excerpted'),
          t(lines[orphanIdx + 1]?.includes('没有可识别的原因行'),
            `the reasonless FAIL reports NO reason rather than the next failure's, got: ${JSON.stringify(lines)}`),
          t(lines.some((l) => l.startsWith('↳ 失败原因:') && l.includes('AssertionError: expected 1 to be 2')),
            `the next failure still gets its own reason, labelled, got: ${JSON.stringify(lines)}`),
        ];
      },
    },
    {
      id: 'E6',
      name: 'hook and teardown timeouts are recognised reasons too',
      world: () => base({ logs: { 111: OTHER_TIMEOUTS_LOG } }),
      check(r, t) {
        const lines = excerptLines(r);
        return [
          t(lines.some((l) => l.startsWith('↳ 失败原因:') && l.includes('Hook timed out in 10000ms')),
            `the hook-timeout spelling is recognised, got: ${JSON.stringify(lines)}`),
          t(lines.some((l) => l.startsWith('↳ 失败原因:') && l.includes('Teardown timed out in 10000ms')),
            'the teardown-timeout spelling is recognised'),
        ];
      },
    },

    // ── limb (2): cross-PR aggregation ────────────────────────────────────
    {
      id: 'E7',
      name: 'a line reported as a reason is not ALSO printed as its own excerpt line',
      world: () => base({ logs: { 111: ASSERTION_LOG } }),
      check(r, t) {
        const lines = excerptLines(r);
        const dupes = lines.filter((l) => l.includes('AssertionError: SecurityPlugin.init() ran'));
        return [
          t(dupes.length === 1,
            `the assertion appears exactly once -- as the labelled reason -- got ${dupes.length}: ${JSON.stringify(dupes)}`),
          t(dupes[0]?.startsWith('↳ 失败原因:'),
            'and the one occurrence is the labelled one, attached to its FAIL line'),
        ];
      },
    },
    {
      id: 'A1',
      name: 'POSITIVE: the same key on a SECOND distinct PR files exactly ONE anchor',
      world: () => base({
        prNumber: 10008,
        headBranch: `gh-readonly-queue/main/pr-10008-${'a'.repeat(40)}`,
        repoComments: [sightingComment(KEY_A, 10105, 32328768059)],
      }),
      check(r, t) {
        const created = r.calls.issueCreate;
        return [
          t(created.length === 1, `exactly one anchor issue is filed, got ${created.length}`),
          t(r.calls.issueUpdate.length === 0, 'nothing is refreshed -- there was nothing to refresh'),
          t((created[0]?.body ?? '').includes(`<!-- queue-signature-anchor:${KEY_A} -->`),
            'the anchor carries the stable per-key marker that makes it findable next time'),
          t(/\|\s*#10105\s*\|/.test(created[0]?.body ?? '') && /\|\s*#10008\s*\|/.test(created[0]?.body ?? ''),
            `both victim PRs are listed in the anchor, got: ${JSON.stringify(created[0]?.body ?? '')}`),
          t((created[0]?.title ?? '') === `Queue-flake anchor: ${KEY_A}`,
            'the title is stable across refreshes -- a count in it would make the anchor unfindable'),
          t(postedBody(r).includes(`#${created[0]?.number}`),
            "the victim's comment links the anchor"),
          t(postedBody(r).includes(`<!-- queue-signature:${KEY_A}|pr=10008|run=${r.world.runId} -->`),
            'this ejection records its own sighting for the next one to read'),
        ];
      },
    },
    {
      id: 'A2',
      name: 'IDEMPOTENCY: a THIRD ejection REFRESHES the open anchor and files no second one',
      // Driven as a pair: run 1 produces the anchor and the comment, run 2's
      // world is built out of run 1's OUTPUT. A fixture that hand-wrote the
      // anchor would prove each half while leaving the two runs free to
      // disagree about the marker's spelling, which is the only way this can
      // actually break.
      world: () => base({
        prNumber: 10008,
        headBranch: `gh-readonly-queue/main/pr-10008-${'a'.repeat(40)}`,
        repoComments: [sightingComment(KEY_A, 10105, 32328768059)],
      }),
      rerun: (first) => base({
        runId: 90000002,
        prNumber: 10003,
        headBranch: `gh-readonly-queue/main/pr-10003-${'b'.repeat(40)}`,
        repoComments: [
          sightingComment(KEY_A, 10105, 32328768059),
          postedBody(first),
        ],
        // The LABELS come through too. Without them this fixture would describe
        // a label-less anchor, and every lookup -- including one keyed on
        // `finding` -- would have to be judged against the wrong world.
        repoIssues: first.calls.issueCreate.map((c) => ({
          number: c.number, title: c.title, body: c.body, state: 'open', labels: c.labels,
        })),
      }),
      check(r, t, first) {
        const anchor = first.calls.issueCreate[0];
        return [
          t(first.calls.issueCreate.length === 1, 'the first run filed the anchor'),
          t(r.calls.issueCreate.length === 0,
            `the second run files NO new anchor, got ${r.calls.issueCreate.length}`),
          t(r.calls.issueUpdate.length === 1 && r.calls.issueUpdate[0].issue_number === anchor?.number,
            `the second run REFRESHES the same anchor (#${anchor?.number}), got ${JSON.stringify(r.calls.issueUpdate)}`),
          t(/\|\s*#10105\s*\|/.test(r.calls.issueUpdate[0]?.body ?? '')
            && /\|\s*#10008\s*\|/.test(r.calls.issueUpdate[0]?.body ?? '')
            && /\|\s*#10003\s*\|/.test(r.calls.issueUpdate[0]?.body ?? ''),
            `the refreshed body lists all three victims, got: ${JSON.stringify(r.calls.issueUpdate[0]?.body ?? '')}`),
          t(postedBody(r).includes(`#${anchor?.number}`), "the third victim's comment links the SAME anchor"),
        ];
      },
    },
    {
      id: 'A14',
      name: 'GRADED anchor: an OPEN anchor that has been triaged (`finding` taken off) is REFRESHED, not duplicated',
      // The live defect. First-touch grading removes `finding` BY DEFINITION, so
      // a lookup keyed on it stops seeing the anchor the moment a human answers
      // it -- and the next ejection files another anchor, and the next, and the
      // next. This is #14648 as the API returned it: open, `finding` gone,
      // `priority:p1` / `domain:cli` on, and no identity label because it was
      // filed before there was one.
      world: () => base({
        repoComments: [sightingComment(KEY_A, 10105, 32328768059)],
        repoIssues: [anchorIssue(14648, KEY_A, { labels: ['tests', 'priority:p1', 'pm:dispatched', 'domain:cli'] })],
      }),
      check(r, t) {
        return [
          t(r.calls.issueCreate.length === 0,
            `NO second anchor is filed for a key that already has an open one, got ${r.calls.issueCreate.length}: `
              + `${JSON.stringify(r.calls.issueCreate.map((c) => c.title))}`),
          t(r.calls.issueUpdate.length === 1 && r.calls.issueUpdate[0].issue_number === 14648,
            `the graded anchor #14648 is the one refreshed, got ${JSON.stringify(r.calls.issueUpdate.map((u) => u.issue_number))}`),
          t(r.calls.addLabels.some((c) => c.issue_number === 14648 && c.labels.includes('queue-flake-anchor')),
            `and it is ADOPTED -- the identity label is put on it so the next lookup finds it in one bounded query, got ${JSON.stringify(r.calls.addLabels)}`),
          t(postedBody(r).includes('#14648'), "the victim's comment links the anchor that already exists"),
        ];
      },
    },
    {
      id: 'A15',
      name: 'the newest anchor is CLOSED AS DUPLICATE and an older one is open: the OLDER OPEN one is refreshed',
      // The shape the incident actually reached. Closing the duplicates is
      // correct triage; a lookup that filters on state turns it into fuel,
      // because each closure removes the only anchor the lookup could see.
      world: () => base({
        repoComments: [sightingComment(KEY_A, 10105, 32328768059)],
        repoIssues: [
          anchorIssue(14720, KEY_A, { state: 'closed', state_reason: 'duplicate' }),
          anchorIssue(14648, KEY_A, { labels: ['tests', 'priority:p1'] }),
        ],
      }),
      check(r, t) {
        return [
          t(r.calls.issueCreate.length === 0,
            `closing the duplicates does not license a new anchor, got ${r.calls.issueCreate.length}`),
          t(r.calls.issueUpdate.length === 1 && r.calls.issueUpdate[0].issue_number === 14648,
            `the surviving OPEN anchor #14648 is refreshed -- not the closed duplicate, got ${JSON.stringify(r.calls.issueUpdate.map((u) => u.issue_number))}`),
        ];
      },
    },
    {
      id: 'A16',
      name: 'every anchor for the key is CLOSED AS DUPLICATE: nothing is filed, and the comment says where the conversation went',
      // GitHub's issue payload carries `state_reason: duplicate` but not the
      // duplicate's TARGET, so the canonical cannot be followed from here.
      // Filing a fresh anchor would be closed as a duplicate in turn -- the loop
      // this whole lookup exists to stop -- so the run NAMES the closure and
      // decides nothing, which is this workflow's declared boundary.
      world: () => base({
        repoComments: [sightingComment(KEY_A, 10105, 32328768059)],
        repoIssues: [anchorIssue(14720, KEY_A, { state: 'closed', state_reason: 'duplicate' })],
      }),
      check(r, t) {
        return [
          t(r.calls.issueCreate.length === 0,
            `no anchor is filed into a closed-as-duplicate chain, got ${r.calls.issueCreate.length}`),
          t(r.calls.issueUpdate.length === 0, 'and the closed duplicate is not written to either'),
          t(r.log.warning.some((x) => /anchor not created/i.test(x.props?.title ?? '')),
            `the run is annotated, got titles: ${JSON.stringify(r.log.warning.map((x) => x.props?.title))}`),
          t(postedBody(r).includes('#14720'),
            "the victim's comment names the closed anchor, so the fact is not only in a log line"),
        ];
      },
    },
    {
      id: 'A17',
      name: 'the only anchor for the key was closed ON ITS MERITS: a REGRESSION anchor is filed, and it links the old one',
      // The other side of A16, and the reason state alone cannot decide this.
      // Closed-as-duplicate means the conversation moved; closed-as-resolved
      // means it was answered and the file is ejecting PRs again. Only the
      // second one earns a new anchor, and only if it says what it regressed
      // from -- otherwise the previous answer is lost.
      world: () => base({
        repoComments: [sightingComment(KEY_A, 10105, 32328768059)],
        repoIssues: [anchorIssue(14300, KEY_A, { state: 'closed', state_reason: 'completed', labels: ['queue-flake-anchor'] })],
      }),
      check(r, t) {
        const created = r.calls.issueCreate[0];
        return [
          t(r.calls.issueCreate.length === 1,
            `a resolved anchor does not silence a returning flake, got ${r.calls.issueCreate.length} created`),
          t((created?.body ?? '').includes('#14300'),
            `the new anchor LINKS the closed one, got: ${JSON.stringify(created?.body ?? '')}`),
          t((created?.body ?? '').includes('回归'),
            'and says it is a regression rather than presenting itself as the first sighting'),
          t((created?.labels ?? []).includes('queue-flake-anchor'),
            `the new anchor carries the identity label, so grading it cannot hide it, got ${JSON.stringify(created?.labels)}`),
        ];
      },
    },
    {
      id: 'A12',
      name: 'SPECULATIVE STACK: three victims of ONE stack score as ONE independent hit',
      // The recorded incident, re-scored. Its three "distinct pull requests"
      // were #12843 and the two PRs GitHub had queued on top of it; only #12843
      // owned the failure, and establishing that by hand cost two seats real
      // time. A change to a counting rule that cannot re-score the incident that
      // motivated it is not verified, so this scenario IS that incident.
      world: () => base({
        runId: 33141213420,
        prNumber: 12855,
        headSha: INCIDENT.head12855,
        headBranch: `gh-readonly-queue/main/pr-12855-${INCIDENT.head12851}`,
        repoComments: [
          sightingComment(KEY_A, 12843, 33140380738),
          sightingComment(KEY_A, 12851, 33141029941),
        ],
        queueRuns: [
          queueRun(33140380738, 12843, INCIDENT.mainTip, INCIDENT.head12843),
          queueRun(33141029941, 12851, INCIDENT.head12843, INCIDENT.head12851),
        ],
      }),
      check(r, t) {
        const body = r.calls.issueCreate[0]?.body ?? '';
        return [
          t(r.calls.issueCreate.length === 1,
            `the anchor is STILL filed — the trigger is untouched, only the count is honest (got ${r.calls.issueCreate.length})`),
          t(/\*\*3 pull requests\*\*/.test(body),
            `the raw victim count is still reported as 3 rather than hidden, got: ${JSON.stringify(body.slice(0, 240))}`),
          t(/\*\*1 independent hit\*\*/.test(body),
            `and it is SCORED as one independent hit, got: ${JSON.stringify(body.slice(0, 240))}`),
          t(/\|\s*#12843\s*\|\s*S1 · root\s*\|/.test(body),
            `#12843 — the only PR that owned the failure — is the stack ROOT, got: ${JSON.stringify(body)}`),
          t(/\|\s*#12851\s*\|\s*S1 · inherited\s*\|/.test(body)
            && /\|\s*#12855\s*\|\s*S1 · inherited\s*\|/.test(body),
            '#12851 and #12855 are marked INHERITED — they were merely behind it in the queue'),
          t(body.includes('Queue depth is not evidence'),
            'the anchor says WHY the raw count overstates, instead of just printing a smaller number'),
          t(postedBody(r).includes('同属 **1 条投机栈**'),
            "the victim's own triage comment carries the same reading as the anchor"),
        ];
      },
    },
    {
      id: 'A13',
      name: 'FALSE-NEGATIVE GUARD: three UNRELATED victims still count as three',
      // The symmetric risk, and the reason the stack test is `base === head` on
      // FULL shas: a prefix comparison or a time ordering would fuse these three
      // into one stack and under-report a real cross-PR signal. Trading the false
      // positive for a false negative is strictly worse here.
      world: () => base({
        repoComments: [
          sightingComment(KEY_A, 10105, 32328768059),
          sightingComment(KEY_A, 10003, 32328768060),
        ],
        queueRuns: [
          queueRun(32328768059, 10105, 'b'.repeat(40), 'c'.repeat(40)),
          queueRun(32328768060, 10003, 'd'.repeat(40), 'e'.repeat(40)),
        ],
      }),
      check(r, t) {
        const body = r.calls.issueCreate[0]?.body ?? '';
        return [
          t(r.calls.issueCreate.length === 1, `one anchor is filed, got ${r.calls.issueCreate.length}`),
          t(/\*\*3 pull requests\*\*/.test(body) && /\*\*3 independent hits\*\*/.test(body),
            `three victims, three independent hits — no stack was invented, got: ${JSON.stringify(body.slice(0, 240))}`),
          t((body.match(/\|\s*independent\s*\|/g) ?? []).length === 3,
            `every row is marked independent, got: ${JSON.stringify(body)}`),
          t(!body.includes('Queue depth is not evidence'),
            'the stack-inheritance caveat is ABSENT — it must not become boilerplate on every anchor'),
          t(!/could not be placed in a stack/.test(body),
            'every victim WAS placed, so the "unresolved" hedge does not appear either'),
        ];
      },
    },
    {
      id: 'A18',
      name: 'TRANSITIVE STACK: a victim stacked on another THROUGH green, non-victim groups is ONE independent hit',
      // The #26247 reading, re-scored. A ← B ← C ← D with only A and D red:
      // D's base is C's head, C's base is B's head, B's base is A's head. B and
      // C are not victims (their affected-only selection never ran the failing
      // package), so a stack test that unions only through VICTIM runs never
      // sees the chain and reports two independent hits for one break.
      world: () => base({
        runId: 37500000004,
        prNumber: 26198,
        headSha: CHAIN.head26198,
        headBranch: `gh-readonly-queue/main/pr-26198-${CHAIN.head26210}`,
        repoComments: [sightingComment(KEY_A, 26064, 37500000001)],
        queueRuns: [
          queueRun(37500000001, 26064, CHAIN.mainTip, CHAIN.head26064),
          queueRun(37500000002, 26158, CHAIN.head26064, CHAIN.head26158, 'success'),
          queueRun(37500000003, 26210, CHAIN.head26158, CHAIN.head26210, 'success'),
          // The index is data, not git: a loop in it (here behind main's tip,
          // where no victim lives) must END the walk, not hang the job, and
          // must fuse nothing it reaches.
          queueRun(37500000005, 26001, pad('c1c1e'), CHAIN.mainTip, 'success'),
          queueRun(37500000006, 26002, CHAIN.mainTip, pad('c1c1e'), 'success'),
        ],
      }),
      check(r, t) {
        const body = r.calls.issueCreate[0]?.body ?? '';
        return [
          t(r.calls.issueCreate.length === 1, `one anchor is filed, got ${r.calls.issueCreate.length}`),
          t(/\*\*2 pull requests\*\*/.test(body),
            `the raw victim count is 2 — the green groups are NOT victims and are not listed, got: ${JSON.stringify(body.slice(0, 240))}`),
          t(/\*\*1 independent hit\*\*/.test(body),
            `and the chain through the green groups scores ONE independent hit, got: ${JSON.stringify(body.slice(0, 240))}`),
          t(/\|\s*#26064\s*\|\s*S1 · root\s*\|/.test(body),
            `#26064 — the queued commit that broke — is the stack ROOT, got: ${JSON.stringify(body)}`),
          t(/\|\s*#26198\s*\|\s*S1 · inherited\s*\|/.test(body),
            '#26198 is marked INHERITED — it was built on #26064 two green groups later'),
          t(!/#2615[8]|#2621[0]|#2600[12]/.test(body),
            'no green group is promoted to a victim row'),
          t(!/could not be placed in a stack/.test(body),
            'both victims WERE placed, so the "unresolved" hedge does not appear'),
          t(postedBody(r).includes('同属 **1 条投机栈**'),
            "the victim's own triage comment carries the same reading as the anchor"),
        ];
      },
    },
    {
      id: 'A19',
      name: 'PASSED ON RETRY, then landed: two real ejections after it are still two independent hits',
      world: () => base({
        runId: 104, prNumber: 104, headSha: LANDED.head104,
        headBranch: `gh-readonly-queue/main/pr-104-${LANDED.head102}`,
        repoComments: [retriedComment(KEY_A, 101, 1), sightingComment(KEY_A, 103, 3)],
        queueRuns: [
          queueRun(1, 101, LANDED.mainTip, LANDED.head101, 'success'),
          queueRun(2, 102, LANDED.head101, LANDED.head102, 'success'),
          queueRun(3, 103, LANDED.head102, LANDED.head103),
        ],
      }),
      check(r, t) {
        const body = r.calls.issueCreate[0]?.body ?? '';
        return [
          t(r.calls.issueCreate.length === 1, `one anchor is filed, got ${r.calls.issueCreate.length}`),
          t(/ejected \*\*2 pull requests\*\*/.test(body) && /\*\*3 independent hits\*\*/.test(body),
            `two ejected, three independent hits, got: ${JSON.stringify(body.slice(0, 240))}`),
          t([101, 103, 104].every((pr) => new RegExp(`\\|\\s*#${pr}\\s*\\|\\s*independent\\s*\\|`).test(body)),
            `no row is a root or inherited, got: ${JSON.stringify(body)}`),
          t(/#101 hit it too and was not ejected/.test(body) && body.includes('(passed on retry)'),
            'and #101 is named as the pull the retry kept'),
          t(!body.includes('Queue depth is not evidence') && !/could not be placed in a stack/.test(body),
            'nobody is called a bystander, and every run was in the index'),
          t(postedBody(r).includes('**3 个互相独立的 PR**'), "the victim's own comment carries the same count"),
        ];
      },
    },
    {
      id: 'A20',
      name: 'the retry rule is per RUN: a pull that passed on retry once and was EJECTED later is still the root of what stacked on it',
      world: () => base({
        runId: 104, prNumber: 104, headSha: LANDED.head104,
        headBranch: `gh-readonly-queue/main/pr-104-${LANDED.head103}`,
        repoComments: [retriedComment(KEY_A, 101, 1), sightingComment(KEY_A, 101, 3)],
        queueRuns: [
          queueRun(1, 101, LANDED.mainTip, LANDED.head101, 'cancelled'),
          queueRun(3, 101, LANDED.head102, LANDED.head103),
        ],
      }),
      check(r, t) {
        const body = r.calls.issueCreate[0]?.body ?? '';
        return [
          t(/ejected \*\*2 pull requests\*\*/.test(body) && /\*\*1 independent hit\*\*/.test(body),
            `one stack, one hit, got: ${JSON.stringify(body.slice(0, 240))}`),
          t(/\|\s*#101\s*\|\s*S1 · root\s*\|/.test(body) && /\|\s*#104\s*\|\s*S1 · inherited\s*\|/.test(body),
            `#101's ejection is the root, #104 inherited it, got: ${JSON.stringify(body)}`),
        ];
      },
    },
    {
      id: 'A21',
      name: 'a live spec that failed TWICE is keyed as its retry record was, so the earlier pass on retry is counted',
      world: () => base({
        runId: 104, prNumber: 104, headSha: LANDED.head104,
        headBranch: `gh-readonly-queue/main/pr-104-${LANDED.head102}`,
        jobs: [{ ...shardJob(111, 'Live E2E UI'), steps: [{ name: 'Run the live e2e specs', conclusion: 'failure' }] }],
        // Playwright's own list line names the file in a shape no pattern here
        // takes; the lines after it are the retry script's.
        logs: {
          111: asJobLog([
            '  \u2718  1 [chromium] \u203a studio-editor.spec.ts:91:5 \u203a studio \u203a publishes (31.0s)',
            ...failLines([{ file: LIVE_KEY, error: null, tests: [{ name: 'studio > publishes', state: 'failed', reason: 'TimeoutError: locator.click: Timeout 30000ms exceeded.' }] }]),
          ].join('\n')),
        },
        repoComments: [retriedComment(LIVE_KEY, 101, 1)],
        queueRuns: [
          queueRun(1, 101, LANDED.mainTip, LANDED.head101, 'success'),
          queueRun(2, 102, LANDED.head101, LANDED.head102, 'success'),
        ],
      }),
      check(r, t) {
        const body = r.calls.issueCreate[0]?.body ?? '';
        return [
          t(r.calls.issueCreate[0]?.title === `Queue-flake anchor: ${LIVE_KEY}`,
            `the anchor is the record's own key, got ${JSON.stringify(r.calls.issueCreate.map((c) => c.title))}`),
          t(/ejected \*\*1 pull request\*\*/.test(body) && /\*\*2 independent hits\*\*/.test(body),
            `one ejected, two hits, got: ${JSON.stringify(body.slice(0, 240))}`),
          t(excerptLines(r).some((l) => l.startsWith('↳ 失败原因: Error: TimeoutError:')),
            `the reason line is read too, got: ${JSON.stringify(excerptLines(r))}`),
        ];
      },
    },
    {
      id: 'A3',
      name: 'NEGATIVE: two ejections with DIFFERENT keys produce no anchor at all',
      world: () => base({
        prNumber: 10008,
        // The ledger carries another PR's ejection on a DIFFERENT key, and that
        // key has itself already been seen twice. Neither fact may reach this
        // run: an ejection must not file an anchor for a signature it did not hit.
        repoComments: [
          sightingComment(KEY_B, 10105, 32328768059),
          sightingComment(KEY_B, 10003, 32328768060),
        ],
      }),
      check(r, t) {
        return [
          t(r.calls.issueCreate.length === 0, `no anchor is filed, got ${r.calls.issueCreate.length}`),
          t(r.calls.issueUpdate.length === 0, 'nothing is refreshed either'),
          t(postedBody(r).includes('只有本 PR 撞到过'),
            'the comment says this key has been seen on this PR alone -- "seen once" must not read like "not looked at"'),
        ];
      },
    },
    {
      id: 'A4',
      name: 'NEGATIVE: the SAME PR twice is one distinct PR, and files no anchor',
      world: () => base({
        prNumber: 10008,
        repoComments: [
          sightingComment(KEY_A, 10008, 32328768059),
          sightingComment(KEY_A, 10008, 32328768060),
        ],
      }),
      check(r, t) {
        return [
          t(r.calls.issueCreate.length === 0,
            `two ejections of ONE PR are not >= 2 distinct PRs, got ${r.calls.issueCreate.length} anchor(s)`),
          t(r.calls.issueUpdate.length === 0, 'nothing is refreshed either'),
          t(postedBody(r).includes('只有本 PR 撞到过'), 'the comment reports it as a single-PR signature'),
        ];
      },
    },
    {
      id: 'A5',
      name: 'a REDELIVERED workflow_run writes nothing at all -- comment, anchor or ledger',
      world: () => base({
        prNumber: 10008,
        prComments: [`already here\n<!-- merge-queue-triage:90000001 -->`],
        repoComments: [sightingComment(KEY_A, 10105, 32328768059)],
      }),
      check(r, t) {
        return [
          t(r.calls.createComment.length === 0, 'no second comment'),
          t(r.calls.issueCreate.length === 0 && r.calls.issueUpdate.length === 0,
            'no anchor is filed or refreshed -- one queue build contributes its signature once, '
            + `however many times GitHub delivers it, got ${JSON.stringify({ c: r.calls.issueCreate.length, u: r.calls.issueUpdate.length })}`),
          t(r.calls.listCommentsForRepo.length === 0, 'the ledger is not even read'),
        ];
      },
    },
    {
      id: 'A6',
      name: 'ANTI-NO-OP: unreadable logs announce "not measured", never "nothing found"',
      world: () => base({ logs: {}, logErrors: { 111: REFUSED } }),
      check(r, t) {
        return [
          t(r.calls.issueCreate.length === 0, 'no anchor is filed from an unread log'),
          t(r.log.warning.some((x) => /nothing to key on/i.test(x.props?.title ?? '')),
            `the run is annotated, got titles: ${JSON.stringify(r.log.warning.map((x) => x.props?.title))}`),
          t(postedBody(r).includes('这一轮没测到'),
            'the comment distinguishes an absent measurement from an absent signal'),
        ];
      },
    },
    {
      id: 'A7',
      name: 'ANTI-NO-OP: a truncated 24h ledger reports its counts as LOWER BOUNDS',
      world: () => base({
        repoComments: [sightingComment(KEY_A, 10105, 32328768059)],
        repoCommentPages: 'full',
      }),
      check(r, t) {
        return [
          t(r.log.warning.some((x) => /ledger incomplete/i.test(x.props?.title ?? '')),
            `the run is annotated, got titles: ${JSON.stringify(r.log.warning.map((x) => x.props?.title))}`),
          t(postedBody(r).includes('下界'), 'the comment says the distinct-PR count is a lower bound'),
        ];
      },
    },
    {
      id: 'A8',
      name: 'an anchor is NOT created while its absence is unestablished',
      world: () => base({
        repoComments: [sightingComment(KEY_A, 10105, 32328768059)],
        repoIssuePages: 'full',
      }),
      check(r, t) {
        return [
          t(r.calls.issueCreate.length === 0,
            `a duplicate anchor is worse than a late one, got ${r.calls.issueCreate.length} created`),
          t(r.log.warning.some((x) => /anchor not created/i.test(x.props?.title ?? '')),
            `the run is annotated, got titles: ${JSON.stringify(r.log.warning.map((x) => x.props?.title))}`),
          t(postedBody(r).includes('避免开出重复的锚点'), 'the comment explains why no anchor appeared'),
        ];
      },
    },
    {
      id: 'A9',
      name: 'a refused anchor write costs the job nothing, and the comment carries the facts anyway',
      world: () => base({
        repoComments: [sightingComment(KEY_A, 10105, 32328768059)],
        createIssueError: REFUSED,
      }),
      check(r, t) {
        return [
          t(r.log.failed.length === 0,
            `the job is NOT failed by an anchor refusal -- the invariant this workflow publishes is about the COMMENT, got: ${JSON.stringify(r.log.failed)}`),
          t(r.calls.createComment.length === 1, 'the triage comment is still delivered'),
          t(/#10105/.test(postedBody(r)) && /#10008/.test(postedBody(r)),
            'the victim list is in the comment, so no fact existed only in the failed request'),
          t(r.log.warning.some((x) => /anchor not created/i.test(x.props?.title ?? '')), 'and it is annotated'),
        ];
      },
    },
    {
      id: 'A10',
      name: 'a non-queue branch is still ignored, and the aggregation never starts',
      world: () => base({ headBranch: 'main' }),
      check(r, t) {
        return [
          t(r.calls.createComment.length === 0, 'no comment on a non-queue run'),
          t(r.calls.issueCreate.length === 0 && r.calls.issueUpdate.length === 0, 'and no anchor'),
          t(r.calls.logs.length === 0, 'and no job logs are pulled'),
        ];
      },
    },
    {
      id: 'A11',
      name: 'delivery refusal still fails the job and still reproduces the whole triage in the summary',
      world: () => base({
        repoComments: [sightingComment(KEY_A, 10105, 32328768059)],
        prCommentPostError: REFUSED,
      }),
      check(r, t) {
        return [
          t(r.log.failed.length === 1, `the job fails, got ${JSON.stringify(r.log.failed)}`),
          t(r.log.summary.length === 1 && r.log.summary[0].includes('FAIL'),
            'the diagnosis is written where it outlives the request'),
          t(r.log.summary[0].includes('跨 PR 聚合账本读的就是这些评论'),
            'the summary says the sighting was lost with the comment -- the ledger reads comments, '
            + 'so an undelivered comment is invisible to every later aggregation'),
        ];
      },
    },
    // ── limb (3): infra:no-runner classification and the re-queue budget ──
    {
      id: 'N1',
      name: 'REAL record (run 37374282440): one shard never got a runner -> `infra:no-runner`, re-queue ONCE',
      world: () => noRunnerWorld(),
      check(r, t) {
        const body = postedBody(r);
        return [
          t(body.includes(INFRA_CLASS), `the comment NAMES the class, got: ${JSON.stringify(body.slice(0, 600))}`),
          t(body.includes('`Test Core (5/6)`'), 'the shard that never got a runner is named'),
          t(/聚合 job 的红只因为同族分片没跑：`Test Core`/.test(body), 'the aggregate red is attributed to its own family\'s missing shard'),
          t(body.includes(VERDICT_ONCE), 'the verdict is: re-queue ONCE'),
          t(body.includes('仍然不算通过'), 'the comment restates that a shard that never ran still does not attest as passing'),
          t(body.includes(`<!-- merge-queue-infra:no-runner|pr=21872|head=${PR_HEAD}|run=37374282440 -->`),
            'the durable per-head marker is written, keyed on the PR HEAD (not the queue sha)'),
          t(r.calls.pullsGet.length === 1, `the PR head is read once, got ${r.calls.pullsGet.length}`),
          t(r.calls.listAnnotations.length === 0, 'the record decided every cancelled job, so no annotation is fetched'),
          t(classMarks(body).length === 1 && classMarks(body)[0].cls === 'infra:no-runner',
            `the no-runner marker IS the class marker: one, never doubled, got ${JSON.stringify(classMarks(body))}`),
          t(r.calls.pullsListFiles.length === 0, 'limb (4) does not run on a runner outage'),
          t(r.log.failed.length === 0 && r.calls.createComment.length === 1, 'and the comment is delivered'),
        ];
      },
    },
    {
      id: 'N2',
      name: 'REAL record (run 37371558473): eight jobs without a runner, two aggregates red -> `infra:no-runner`',
      world: () => noRunnerWorld({ runId: 37371558473, jobs: jobsFixture(root, 37371558473) }),
      check(r, t) {
        const body = postedBody(r);
        return [
          t(body.includes(INFRA_CLASS), 'the class is named'),
          t(body.includes('没拿到 runner 的 job（8 个）'), `all eight no-runner jobs are counted, got: ${JSON.stringify(body.slice(0, 900))}`),
          t(body.includes('`Build Core`'), 'a no-runner job outside any shard family (`Build Core`) is named too'),
          t(body.includes('`Test Core`') && body.includes('`Dogfood Regression Gate`'), 'both aggregates are explained by their own families'),
          t(body.includes(VERDICT_ONCE), 'first no-runner red on this head -> once'),
        ];
      },
    },
    {
      id: 'N3',
      name: 'the SECOND no-runner red on the SAME head goes to a person, and is not re-queued',
      // Driven as a pair, like A2: run 2 reads run 1's OWN comment, so the
      // marker's spelling cannot drift between writer and reader unnoticed.
      world: () => noRunnerWorld(),
      rerun: (first) => noRunnerWorld({ runId: 37374999999, prComments: [postedBody(first)] }),
      check(r, t, first) {
        const body = postedBody(r);
        return [
          t(postedBody(first).includes(VERDICT_ONCE), 'the first run granted the one re-queue'),
          t(body.includes(INFRA_CLASS), 'the second run still names the class'),
          t(body.includes(VERDICT_PERSON), `the second run sends it to a person, got: ${JSON.stringify(body.slice(0, 900))}`),
          t(!body.includes(VERDICT_ONCE), 'and does NOT grant a second re-queue'),
          t(body.includes('37374282440'), 'it names the earlier queue build that spent the budget'),
        ];
      },
    },
    {
      id: 'N4',
      name: 'the budget is PER HEAD: a no-runner marker for an OLDER head does not spend the new head\'s re-queue',
      world: () => noRunnerWorld({
        prComments: [`earlier\n<!-- merge-queue-infra:no-runner|pr=21872|head=${'e'.repeat(40)}|run=37000000000 -->`],
      }),
      check(r, t) {
        return [
          t(postedBody(r).includes(VERDICT_ONCE), 'a new head gets its own one re-queue'),
          t(!postedBody(r).includes(VERDICT_PERSON), 'and is not sent to a person on an old head\'s account'),
        ];
      },
    },
    {
      id: 'N5',
      name: 'a REAL shard failure is `failure`, earns no re-queue, and writes no no-runner marker',
      world: () => base(),
      check(r, t) {
        const body = postedBody(r);
        return [
          t(body.includes(FAILURE_CLASS), `the class is named as failure, got: ${JSON.stringify(body.slice(0, 600))}`),
          t(!body.includes(INFRA_CLASS) && !body.includes('重排判定'), 'no infra class and no re-queue verdict'),
          t(!body.includes('merge-queue-infra:no-runner|'), 'no per-head marker is written -- a real failure spends no budget'),
          // Contract change (limb 4, ruling record 7465337021): EVERY comment now
          // names the head in its class marker, so the head IS read for a
          // failure too -- once. What a failure still never gets is the
          // no-runner marker above, the one that spends the re-queue budget.
          t(r.calls.pullsGet.length === 1, `the PR head is read once, for the class marker, got ${r.calls.pullsGet.length}`),
          t(classMarks(body).length === 1 && classMarks(body)[0].cls === 'failure' && classMarks(body)[0].head === 'c'.repeat(40),
            `one failure class marker names the head, got ${JSON.stringify(classMarks(body))}`),
          t(r.calls.pullsListFiles.length === 0, 'a job no turbo annotation places is never compared against the files'),
        ];
      },
    },
    {
      id: 'N6',
      name: 'MIXED: a no-runner shard beside a REAL failing shard is `failure`, never re-queued',
      world: () => noRunnerWorld({
        jobs: [
          ...jobsFixture(root, 37374282440).filter((j) => j.name !== 'Test Core (2/6)'),
          shardJob(111, 'Test Core (2/6)'),
        ],
        logs: { 111: TIMEOUT_LOG },
      }),
      check(r, t) {
        const body = postedBody(r);
        return [
          t(body.includes(FAILURE_CLASS), `the class is failure, got: ${JSON.stringify(body.slice(0, 900))}`),
          t(!body.includes('重排判定'), 'no re-queue verdict at all'),
          t(body.includes('另有 1 个 job 没拿到 runner') && body.includes('Test Core (2/6) · failure'),
            'the no-runner job is still reported, and the red it cannot explain is named'),
          t(!body.includes('merge-queue-infra:no-runner|'), 'no per-head marker'),
        ];
      },
    },
    {
      id: 'N7',
      name: 'ANNOTATION leg: a cancelled job that DID get a runner is no-runner only if its check run says so',
      world: () => noRunnerWorld({
        jobs: jobsFixture(root, 37374282440).map((j) => (j.name === 'Test Core (5/6)'
          ? { ...j, runner_name: 'GitHub Actions 1001213999', runner_id: 1001213999 }
          : j)),
        annotations: { 111979038621: JSON.parse(fixture(root, 'check-run-111979038621.annotations.json')) },
      }),
      rerun: () => noRunnerWorld({
        // The control: same record, NO such annotation -- a job-level timeout
        // or a manual cancel looks exactly like this, and is not weather.
        jobs: jobsFixture(root, 37374282440).map((j) => (j.name === 'Test Core (5/6)'
          ? { ...j, runner_name: 'GitHub Actions 1001213999', runner_id: 1001213999 }
          : j)),
      }),
      check(r, t, first) {
        return [
          t(first.calls.listAnnotations.includes(111979038621), 'the annotation is read for the undecided cancelled job'),
          t(postedBody(first).includes(INFRA_CLASS) && postedBody(first).includes(VERDICT_ONCE),
            'the real "not acquired by Runner" annotation classifies it'),
          t(postedBody(r).includes(FAILURE_CLASS) && !postedBody(r).includes('重排判定'),
            'without the annotation the same record is `failure`, with no re-queue'),
        ];
      },
    },
    {
      id: 'N8',
      name: 'NOT KNOWING is never `once`: an unreadable PR head or comment list leaves the verdict unknown',
      world: () => noRunnerWorld({ prGetError: REFUSED }),
      rerun: () => noRunnerWorld({ prCommentsError: REFUSED }),
      check(r, t, first) {
        return [
          t(postedBody(first).includes(INFRA_CLASS) && postedBody(first).includes(VERDICT_UNKNOWN)
            && !postedBody(first).includes(VERDICT_ONCE), 'head unreadable -> unknown, not once'),
          t(!postedBody(first).includes('merge-queue-infra:no-runner|'), 'and no marker keyed on a head it never read'),
          t(postedBody(r).includes(VERDICT_UNKNOWN) && !postedBody(r).includes(VERDICT_ONCE),
            `comments unreadable -> unknown, not once, got: ${JSON.stringify(postedBody(r).slice(0, 900))}`),
          t(postedBody(r).includes(`head=${PR_HEAD}|run=`), 'the sighting is still recorded when the head IS known'),
        ];
      },
    },
    {
      id: 'N9',
      name: 'an aggregate red is explained only by its OWN family: a no-runner `Test Core` shard does not excuse a red `Dogfood Regression Gate`',
      world: () => noRunnerWorld({
        jobs: [
          ...jobsFixture(root, 37374282440),
          {
            id: 222, name: 'Dogfood Regression Gate', conclusion: 'failure', runner_name: 'GitHub Actions 1',
            html_url: 'https://github.com/objectstack-ai/objectstack/actions/runs/1/job/222',
            steps: [{ name: 'Verify dogfood shard results', conclusion: 'failure' }],
          },
        ],
      }),
      check(r, t) {
        return [
          t(postedBody(r).includes(FAILURE_CLASS), `the unexplained aggregate keeps it failure, got: ${JSON.stringify(postedBody(r).slice(0, 900))}`),
          t(!postedBody(r).includes('重排判定'), 'no re-queue verdict'),
        ];
      },
    },
    {
      id: 'N10',
      name: 'an unreadable annotation is never read as no-runner, and says so',
      world: () => noRunnerWorld({
        jobs: jobsFixture(root, 37374282440).map((j) => (j.name === 'Test Core (5/6)'
          ? { ...j, runner_name: 'GitHub Actions 1001213999' }
          : j)),
        annotationErrors: { 111979038621: httpError(403, 'Resource not accessible by integration') },
      }),
      check(r, t) {
        return [
          t(postedBody(r).includes(FAILURE_CLASS), 'the build reads as failure'),
          t(postedBody(r).includes('注解读不到'), 'the comment says the annotation could not be read'),
          t(r.log.warning.some((x) => /classification incomplete/i.test(x.props?.title ?? '')), 'and the run is annotated'),
        ];
      },
    },
    // ── limb (4): the class marker, and `unrelated` read from the record ──
    {
      id: 'U1',
      name: 'REAL record (run 47523955190, PR #39796): a plugin-dev shard the pull never touched -> `unrelated`, marker names the head',
      world: () => redWorld(),
      check(r, t) {
        const body = postedBody(r);
        const marks = classMarks(body);
        return [
          t(body.includes(UNRELATED_CLASS), `the class is named unrelated, got: ${JSON.stringify(body.slice(0, 900))}`),
          t(!body.includes(FAILURE_CLASS) && !body.includes(INFRA_CLASS), 'and no other class'),
          t(marks.length === 1 && marks[0].cls === 'unrelated' && marks[0].pr === 39796
            && marks[0].head === PR39796_HEAD && marks[0].run === '47523955190',
          `exactly one class marker, keyed on the PR HEAD (not the queue sha), got ${JSON.stringify(marks)}`),
          t(body.includes('`packages/plugins/plugin-dev`（Test Core (7/12)）'), 'the failing package and its job are named'),
          t(/fail-fast 被取消.*`Test Core \(2\/12\)`/.test(body), 'the fail-fast siblings are named as such'),
          t(body.includes('这不是依赖分析'), 'the comment states the limit: directories, not a dependency analysis'),
          t(r.calls.pullsGet.length === 1 && r.calls.pullsListFiles.length === 1, 'the head and the file list are each read once'),
          t(r.calls.listAnnotations.includes(145687017663), 'the failing shard\'s annotations are read'),
          t(!body.includes('merge-queue-infra:no-runner|'), 'no no-runner marker -- this is not a runner outage'),
          t(r.log.failed.length === 0 && r.calls.createComment.length === 1, 'and the comment is delivered'),
        ];
      },
    },
    {
      id: 'U2',
      name: 'RELATED: the same record, but the pull changes a file under the failing package -> `failure`, and says why',
      world: () => redWorld({ prFiles: [...PR39796.files, { filename: 'packages/plugins/plugin-dev/src/dev-plugin.ts', status: 'modified' }] }),
      check(r, t) {
        const body = postedBody(r);
        const marks = classMarks(body);
        return [
          t(body.includes(FAILURE_CLASS) && !body.includes(UNRELATED_CLASS), `the class stays failure, got: ${JSON.stringify(body.slice(0, 900))}`),
          t(body.includes('本 PR 改动触及失败的包：`packages/plugins/plugin-dev`'), 'the touched package is named'),
          t(marks.length === 1 && marks[0].cls === 'failure' && marks[0].head === PR39796_HEAD, `a failure marker names the head, got ${JSON.stringify(marks)}`),
        ];
      },
    },
    {
      id: 'U3',
      name: 'MIXED: one failing shard outside the pull, a second one inside it -> `failure`',
      world: () => redWorld({
        jobs: [...jobsFixture(root, 47523955190), { ...shardJob(333, 'Test Core (9/12)'), runner_name: 'GitHub Actions 1' }],
        annotations: { ...RED_ANN, 333: [turboAnnotation('packages/services/service-knowledge')] },
      }),
      check(r, t) {
        const body = postedBody(r);
        return [
          t(body.includes(FAILURE_CLASS) && !body.includes(UNRELATED_CLASS), `one touched package is enough, got: ${JSON.stringify(body.slice(0, 900))}`),
          t(body.includes('`packages/services/service-knowledge`') && !body.includes('触及失败的包：`packages/plugins/plugin-dev`'),
            'only the touched package is named as touched'),
          t(classMarks(body)[0]?.cls === 'failure', 'the marker says failure'),
        ];
      },
    },
    {
      id: 'U4',
      name: 'UNKNOWN package: a shard killed before turbo reported (exit 143, real shape) is never `unrelated`, and the file list is not even read',
      world: () => redWorld({
        annotations: { ...RED_ANN, 145687017663: [{ annotation_level: 'failure', message: 'Process completed with exit code 143.' }] },
      }),
      rerun: () => redWorld({
        jobs: [...jobsFixture(root, 47523955190), { ...shardJob(444, 'Build Core'), steps: [{ name: 'Build', conclusion: 'failure' }] }],
      }),
      check(r, t, first) {
        return [
          t(postedBody(first).includes(FAILURE_CLASS) && postedBody(first).includes('无可读的 turbo 包注解'),
            `no turbo annotation -> failure, and it says so, got: ${JSON.stringify(postedBody(first).slice(0, 900))}`),
          t(first.calls.pullsListFiles.length === 0, 'nothing to compare, so the file list is not read'),
          t(postedBody(r).includes(FAILURE_CLASS) && postedBody(r).includes('Build Core（无可读的 turbo 包注解）'),
            'a second failing job the record cannot place keeps the whole build failure'),
        ];
      },
    },
    {
      id: 'U5',
      name: 'a ROOT task (turbo dir = the workspace root, e.g. test:repo) contains every file -> never `unrelated`',
      world: () => redWorld({
        annotations: { ...RED_ANN, 145687017663: [turboAnnotation('')] },
      }),
      check(r, t) {
        const body = postedBody(r);
        return [
          t(body.includes(FAILURE_CLASS) && body.includes('`(workspace root)`'), `the root is touched by every pull, got: ${JSON.stringify(body.slice(0, 900))}`),
        ];
      },
    },
    {
      id: 'U6',
      name: 'a cancelled sibling WITHOUT the platform\'s fail-fast annotation is unexplained -> `failure`',
      world: () => redWorld({
        annotations: { ...RED_ANN, 145687017717: [{ annotation_level: 'failure', message: 'The operation was canceled.' }] },
      }),
      check(r, t) {
        return [
          t(postedBody(r).includes(FAILURE_CLASS) && postedBody(r).includes('Test Core (5/12) · cancelled'),
            `the unexplained cancel is named, got: ${JSON.stringify(postedBody(r).slice(0, 900))}`),
        ];
      },
    },
    {
      id: 'U7',
      name: 'NOT KNOWING the pull\'s files is never `unrelated`: a truncated listing, a refused one',
      world: () => redWorld({ prChangedFiles: 3001 }),
      rerun: () => redWorld({ prFilesError: REFUSED }),
      check(r, t, first) {
        return [
          t(postedBody(first).includes(FAILURE_CLASS) && postedBody(first).includes('文件列表不完整'),
            `truncated -> failure, got: ${JSON.stringify(postedBody(first).slice(0, 900))}`),
          t(postedBody(r).includes(FAILURE_CLASS) && postedBody(r).includes('读不到本 PR 的文件列表'), 'refused -> failure'),
          t(classMarks(postedBody(r))[0]?.cls === 'failure', 'the marker still names the head, with class failure'),
        ];
      },
    },
    {
      id: 'U8',
      name: 'an unreadable PR head writes NO class marker -- a marker never names a head nobody read',
      world: () => redWorld({ prGetError: REFUSED }),
      check(r, t) {
        const body = postedBody(r);
        return [
          t(body.includes(FAILURE_CLASS), 'the class falls back to failure'),
          t(!/<!-- merge-queue-(?:unrelated|failure)\|/.test(body), `no class marker at all, got: ${JSON.stringify(body.slice(-600))}`),
          t(r.calls.pullsListFiles.length === 0, 'and the file list is not read'),
        ];
      },
    },
    {
      id: 'U9',
      name: 'a RENAME out of the failing package touches it (previous_filename counts)',
      world: () => redWorld({
        prFiles: [...PR39796.files, { filename: 'packages/plugins/knowledge-turso/src/moved.ts', previous_filename: 'packages/plugins/plugin-dev/src/moved.ts', status: 'renamed' }],
      }),
      check(r, t) {
        return [t(postedBody(r).includes('本 PR 改动触及失败的包：`packages/plugins/plugin-dev`'), `the rename's old path counts, got: ${JSON.stringify(postedBody(r).slice(0, 900))}`)];
      },
    },
    {
      id: 'U10',
      name: 'a SIBLING directory sharing the prefix (`plugin-dev-extra`) is not the failing package',
      world: () => redWorld({ prFiles: [...PR39796.files, { filename: 'packages/plugins/plugin-dev-extra/src/x.ts', status: 'added' }] }),
      check(r, t) {
        return [t(postedBody(r).includes(UNRELATED_CLASS), `a path-prefix match is not a directory match, got: ${JSON.stringify(postedBody(r).slice(0, 900))}`)];
      },
    },
    {
      id: 'U11',
      name: 'an aggregate red is accounted for only by a placed shard of its OWN family',
      world: () => redWorld({
        jobs: [
          ...jobsFixture(root, 47523955190),
          {
            id: 555, name: 'Dogfood Regression Gate', conclusion: 'failure', runner_name: 'GitHub Actions 1',
            html_url: 'https://github.com/objectstack-ai/objectstack/actions/runs/1/job/555',
            steps: [{ name: 'Verify dogfood shard results', conclusion: 'failure' }],
          },
        ],
      }),
      check(r, t) {
        return [
          t(postedBody(r).includes(FAILURE_CLASS) && postedBody(r).includes('Dogfood Regression Gate · failure'),
            `a Test Core shard does not account for a Dogfood aggregate, got: ${JSON.stringify(postedBody(r).slice(0, 900))}`),
        ];
      },
    },
    {
      id: 'U12',
      name: 'an unreadable annotation on the failing job is never `unrelated`',
      world: () => redWorld({ annotationErrors: { 145687017663: REFUSED } }),
      check(r, t) {
        return [t(postedBody(r).includes(FAILURE_CLASS) && postedBody(r).includes('注解读不到'), `refused -> failure, got: ${JSON.stringify(postedBody(r).slice(0, 900))}`)];
      },
    },
    // GitHub keeps 10 error annotations per step and 50 per job and drops the
    // rest silently (actions/toolkit docs/problem-matchers.md). Synthetic
    // shapes on the real record: no captured shard has reached a cap (a scan
    // of 53 failing shards on 2026-12-07 found at most 2 turbo annotations).
    {
      id: 'U13',
      name: 'a shard at the per-step ERROR cap (10 failure-level annotations) may have dropped the pull\'s own package -> `failure`',
      world: () => redWorld({
        annotations: {
          ...RED_ANN,
          145687017663: [EXIT_1, ...CAP_DIRS.slice(0, 9).map(turboAnnotation)],
        },
      }),
      check(r, t) {
        const body = postedBody(r);
        return [
          t(body.includes(FAILURE_CLASS) && !body.includes(UNRELATED_CLASS),
            `a record at the cap is not complete, got: ${JSON.stringify(body.slice(0, 900))}`),
          t(body.includes('Test Core (7/12)（注解可能被截断：10 条，failure 级 10 条'), 'the comment names the job and the cap'),
          t(r.calls.pullsListFiles.length === 0, 'nothing placed, so the file list is not read'),
          t(classMarks(body)[0]?.cls === 'failure', 'the marker says failure'),
        ];
      },
    },
    {
      id: 'U14',
      name: 'the cap\'s CONTROL: one failure-level annotation below it (9), none touched -> still `unrelated`',
      world: () => redWorld({
        annotations: {
          ...RED_ANN,
          145687017663: [EXIT_1, ...CAP_DIRS.slice(0, 8).map(turboAnnotation)],
        },
      }),
      check(r, t) {
        const body = postedBody(r);
        return [
          t(body.includes(UNRELATED_CLASS), `nine is below the cap, got: ${JSON.stringify(body.slice(0, 900))}`),
          t(body.includes(`\`${CAP_DIRS[7]}\``), 'every placed package is named'),
        ];
      },
    },
    {
      id: 'U15',
      name: 'a shard at the per-JOB cap (50 annotations, only 2 of them failure-level) -> `failure`',
      world: () => redWorld({
        annotations: {
          ...RED_ANN,
          145687017663: [
            EXIT_1,
            turboAnnotation('packages/plugins/plugin-dev'),
            ...Array.from({ length: 48 }, (_, i) => ({
              path: '.github', annotation_level: 'warning', title: 'Suite-duration ceiling', message: `warning ${i + 1}`,
            })),
          ],
        },
      }),
      check(r, t) {
        const body = postedBody(r);
        return [
          t(body.includes(FAILURE_CLASS) && !body.includes(UNRELATED_CLASS),
            `a record at the job cap is not complete, got: ${JSON.stringify(body.slice(0, 900))}`),
          t(body.includes('Test Core (7/12)（注解可能被截断：50 条，failure 级 2 条'), 'the comment names the job and the count'),
        ];
      },
    },
    {
      id: 'U16',
      name: 'a DIR that spans a line break is no turbo annotation (a multi-line message names no one package) -> `failure`',
      world: () => redWorld({
        annotations: {
          ...RED_ANN,
          145687017663: [EXIT_1, {
            path: '.github', annotation_level: 'failure', title: '',
            message: 'command (/home/runner/work/objectstack/objectstack/packages/zzz\n'
              + '/home/runner/work/objectstack/objectstack/packages/plugins/plugin-dev) pnpm run test exited (1)',
          }],
        },
      }),
      check(r, t) {
        const body = postedBody(r);
        return [
          t(body.includes(FAILURE_CLASS) && body.includes('Test Core (7/12)（无可读的 turbo 包注解）'),
            `a newline inside DIR does not match, got: ${JSON.stringify(body.slice(0, 900))}`),
        ];
      },
    },
  ];
}

// ── Judge ───────────────────────────────────────────────────────────────────

export async function judge(source, root) {
  const failures = [];
  let checked = 0;

  try {
    new AsyncFunction('github', 'context', 'core', source);
  } catch (err) {
    checked++;
    failures.push({ id: 'C0', message: `the shipped script does not compile as an AsyncFunction body -- ${err.message}` });
    return { failures, checked };
  }
  checked++;

  // The permission grant limb (2) needs. A workflow that files issues without
  // it fails at run time, on a red queue build, where nobody is watching.
  const perms = extractPermissions(root);
  checked++;
  if (perms.issues !== 'write') {
    failures.push({ id: 'P0', message: `job \`${JOB}\` must declare \`issues: write\` -- limb (2) files and refreshes an issue. Got: ${JSON.stringify(perms)}` });
  }
  checked++;
  if (perms['pull-requests'] !== 'write') {
    failures.push({ id: 'P0', message: `job \`${JOB}\` must keep \`pull-requests: write\` -- the comment is the primary signal. Got: ${JSON.stringify(perms)}` });
  }
  checked++;
  if (perms.checks !== 'read') {
    failures.push({ id: 'P0', message: `job \`${JOB}\` must declare \`checks: read\` (and no more) -- limb (3) reads the "not acquired by Runner" annotation. Got: ${JSON.stringify(perms)}` });
  }
  checked++;
  if (perms.contents !== undefined) {
    failures.push({ id: 'P0', message: `job \`${JOB}\` must not hold \`contents:\` -- nothing here enqueues, merges or writes a ref; a re-queue credential is a decision to take in the open, not a grant to slip in. Got: ${JSON.stringify(perms)}` });
  }

  for (const s of scenarios(root)) {
    const t = (cond, message) => { checked++; return cond ? null : { id: s.id, message }; };
    let result;
    let first = null;
    try {
      result = await runScript(source, s.world());
      if (typeof s.rerun === 'function') {
        first = result;
        result = await runScript(source, s.rerun(first));
      }
    } catch (err) {
      failures.push({ id: s.id, message: `the harness itself threw -- ${err.message}` });
      continue;
    }
    // Checked for EVERY scenario, ahead of its own assertions: an API the
    // harness does not model is swallowed by the script's own `catch` and
    // reported as a degradation, so no scenario assertion can be trusted to
    // notice it. This is also where the workflow's "decides nothing" boundary
    // is enforced -- a re-queue, a label write or a dispatch would arrive here
    // as an unmodelled call and fail the battery without any scenario having
    // had to anticipate it.
    for (const name of new Set([...(first?.unstubbedCalls ?? []), ...result.unstubbedCalls])) {
      checked++;
      failures.push({
        id: s.id,
        message: `the shipped script called \`${name}()\`, which this harness does not model -- `
          + "the script's own catch absorbed it, so this scenario verified a degradation path rather "
          + 'than the behaviour it names. Model the call in `makeDoubles` (and if it MUTATES anything '
          + 'beyond the triage comment and the anchor issue, read this workflow\'s boundary first).',
      });
    }
    for (const f of s.check(result, t, first)) if (f) failures.push(f);
  }

  return { failures, checked };
}

// ── Reporting ───────────────────────────────────────────────────────────────

function reportProblems(problems) {
  console.error(`check-merge-queue-triage-outcome: ${problems.length} input problem(s) -- the run is NOT a pass\n`);
  for (const p of problems) console.error(`  • ${p}`);
  console.error(`
A harness that could not find its subject has verified nothing, so this exits
non-zero rather than reporting OK (#4690). Either ${WORKFLOW}
moved and this file must follow it, or the step it guards is gone -- and if it
is gone, deleting this check is the honest edit, not letting it pass.`);
}

async function main() {
  const root = repoRoot();
  const { source, problems } = extractScript(root);
  if (problems.length > 0) {
    reportProblems(problems);
    process.exit(1);
  }
  const { failures, checked } = await judge(source, root);
  if (failures.length === 0) {
    console.log(
      `check-merge-queue-triage-outcome: OK (${checked} assertions over ${scenarios(root).length} scenarios, `
        + `driving the ${source.length}-char script extracted from ${WORKFLOW} against real captured logs).`,
    );
    process.exit(0);
  }
  console.error(`check-merge-queue-triage-outcome: ${failures.length} failed assertion(s) over the SHIPPED script\n`);
  for (const f of failures) console.error(`  • [${f.id}] ${f.message}`);
  console.error(`
The subject is the inline script in ${WORKFLOW}, run
under doubles exactly as actions/github-script runs it, over the real captured
logs in ${FIXTURES}/. Fix the workflow, or -- if the
contract genuinely changed -- change the scenario here and say so in the PR
body. Scenario table: node ${SELF} --list`);
  process.exit(1);
}

function list() {
  const root = repoRoot();
  for (const s of scenarios(root)) console.log(`${s.id.padEnd(4)} ${s.name}`);
  console.log(`\n${scenarios(root).length} scenarios over ${WORKFLOW}`);
}

// ── Self-test ───────────────────────────────────────────────────────────────
//
// Each mutation states the anchor it needs. A mutation whose anchor is absent
// is a FAILURE here, not a skip: the substitution would then be a no-op, the
// battery would stay green, and the self-test would report a detector it never
// exercised.
//
// `expect` names the scenarios that must go RED. The optional `keepGreen` names
// scenarios that must NOT move — the other half of the reading, and the only
// half that can catch a detector which reds on everything. A rule that decides
// "these two victims are the same hit" has a false NEGATIVE direction as well as
// a false positive one, and a mutation test that only ever asks for more red
// cannot see it: a stack test degraded into "always one stack" would turn every
// count into 1 and still satisfy every `expect` in this table.

const MUTATIONS = [
  {
    id: 'M1',
    what: 'the reason lookahead is removed, restoring the excerpt that burned 2026-08-20',
    from: '          if (REASON_LINE.test(all[j])) {\n            reason = all[j].trim().slice(0, 200);\n            consumed.add(j);\n            break;\n          }',
    to: '',
    expect: ['E1', 'E2', 'E3', 'E5', 'E6'],
  },
  {
    id: 'M2',
    what: 'the cross marks go back to matching ANYWHERE, so a test TITLE re-enters the excerpt',
    from: 'const FAIL_LINE = /^\\s*(?:\u2717|\u00d7|\u2715)\\s|(?:^|[\\s|])(?:FAIL\\s|AssertionError|STALL)/;',
    to: 'const FAIL_LINE = /(?:^|[\\s|])(?:\u2717|\u00d7|\u2715|FAIL\\s|AssertionError|STALL)/;',
    expect: ['E4'],
  },
  {
    id: 'M3',
    what: 'the lookahead stops at nothing, so one failure borrows the next one\'s reason',
    from: '          if (FAIL_LINE.test(all[j])) break;',
    to: '',
    expect: ['E5'],
  },
  {
    id: 'M3b',
    what: 'the FAIL pattern is tested BEFORE the reason pattern, so `AssertionError` breaks the scan on the line it wanted',
    from: '          if (REASON_LINE.test(all[j])) {\n            reason = all[j].trim().slice(0, 200);\n            consumed.add(j);\n            break;\n          }\n          if (FAIL_LINE.test(all[j])) break;',
    to: '          if (FAIL_LINE.test(all[j])) break;\n          if (REASON_LINE.test(all[j])) {\n            reason = all[j].trim().slice(0, 200);\n            consumed.add(j);\n            break;\n          }',
    expect: ['E2'],
  },
  {
    id: 'M14',
    what: 'a line consumed as a reason is printed a second time as its own excerpt line',
    from: '  if (consumed.has(i)) continue;',
    to: '',
    expect: ['E7'],
  },
  {
    id: 'M4',
    what: 'one sighting is enough to file an anchor',
    from: '  .filter((a) => a.prs.size >= 2)',
    to: '  .filter((a) => a.prs.size >= 1)',
    expect: ['A3', 'A4'],
  },
  {
    id: 'M5',
    what: 'RUNS are counted instead of DISTINCT PRs, so one PR ejecting twice files an anchor',
    from: '  .filter((a) => a.prs.size >= 2)',
    to: '  .filter((a) => [...a.prs.values()].reduce((n, x) => n + x.size, 0) >= 2)',
    expect: ['A4'],
  },
  {
    id: 'M6',
    what: 'every key in the ledger is aggregated, not only the ones THIS ejection hit',
    from: 'const aggregated = runKeys',
    to: 'const aggregated = [...sightings.keys()]',
    expect: ['A3'],
  },
  {
    id: 'M7',
    what: 'an existing anchor is ignored, so every ejection files another one (the duplication claim)',
    from: '  if (existing) {',
    to: '  if (false) {',
    expect: ['A2'],
  },
  {
    id: 'M8',
    what: 'the comment stops carrying sighting markers, so the 24h ledger has nothing to read',
    from: 'const sightingMarkers = runKeys.map((k) => `<!-- queue-signature:${k}|pr=${prNumber}|run=${run.id} -->`);',
    to: 'const sightingMarkers = [];',
    expect: ['A1', 'A2'],
  },
  {
    id: 'M9',
    what: 'the "nothing to key on" announcement is downgraded to an info line, so an unread log reads like a clean one',
    from: '  core.warning(\n    `No signature key could be derived',
    to: '  core.info(\n    `No signature key could be derived',
    expect: ['A6'],
  },
  {
    id: 'M10',
    what: 'the truncated-ledger announcement is downgraded, so a lower bound reads like a count',
    from: '  core.warning(\n    `The 24h sighting ledger was truncated',
    to: '  core.info(\n    `The 24h sighting ledger was truncated',
    expect: ['A7'],
  },
  {
    id: 'M11',
    what: 'an anchor is created without having established that none exists',
    from: '  if (!scanComplete) {',
    to: '  if (false) {',
    expect: ['A8'],
  },
  {
    id: 'M12',
    what: 'an anchor refusal is escalated to a job failure, breaking the published comment invariant',
    from: '    core.warning(`Could not file the anchor issue for ${a.key} (${describe(error)}).`,',
    to: '    core.setFailed(`Could not file the anchor issue for ${a.key} (${describe(error)}).`,',
    expect: ['A9'],
  },
  {
    id: 'M15',
    what: 'the queue base sha goes back to being MATCHED but not CAPTURED, so speculative-stack inheritance is invisible again and queue depth reads as victim count',
    from: 'const QUEUE_REF = /^gh-readonly-queue\\/.+\\/pr-(\\d+)-([0-9a-f]{40})$/;',
    to: 'const QUEUE_REF = /^gh-readonly-queue\\/.+\\/pr-(\\d+)-[0-9a-f]{40}$/;',
    expect: ['A12'],
    // ⚠️ A13 must NOT move. Three unrelated victims read as three either way, so
    // it is the control that proves A12's red comes from the stack test rather
    // than from the anchor body simply having changed shape.
    keepGreen: ['A13'],
  },
  {
    id: 'M16',
    what: 'same-stack is inferred from CO-OCCURRENCE instead of base === head, so unrelated victims fuse into one stack and a real cross-PR signal is under-reported',
    from: '        for (const upstream of producers.get(sha) ?? []) {',
    to: '        for (const upstream of [...producers.values()].flatMap((s) => [...s])) {',
    // The mirror of M15, and the reason both exist. M15 removes the evidence and
    // the count goes UP; M16 stops requiring it and the count goes DOWN. A stack
    // rule can be wrong in either direction, and a battery that only catches one
    // of them would sign off on "everything is one stack" — which reports 1
    // independent hit for every anchor it ever files.
    //
    // ⚠️ A12 is listed here as MEASURED, not as predicted: this mutation leaves
    // A12's count at "1 independent hit" (its three victims really are one
    // stack) and it was first written with A12 as the control. A12 reds anyway,
    // because co-occurrence marks #12843 `inherited` too — it unions with the
    // PRs BEHIND it — and a stack whose every row is inherited names no owner to
    // start from. That the root marker is the sharper detector here, not the
    // count, is the useful half of this entry.
    expect: ['A13', 'A12'],
    // A1 carries no stack of its own, so it is the control that this mutation
    // does not simply red the battery.
    keepGreen: ['A1'],
  },
  {
    id: 'M29',
    what: 'the stack walk stops at the first hop, so a victim stacked on another THROUGH green, non-victim groups reads as an independent hit again',
    from: '        for (const b of basesOf.get(sha) ?? []) frontier.push(b);',
    to: '',
    expect: ['A18'],
    // ⚠️ A12 must NOT move: its stack is victim-on-victim, one hop each, so it is
    // the control that proves A18's red comes from the walk and not from the
    // stack test as a whole. A13 holds the other direction: a stopped walk can
    // only fuse less, never invent a stack.
    keepGreen: ['A12', 'A13'],
  },
  {
    id: 'M45',
    what: 'a run that passed on retry is a stack source, so every ejection after the group landed reads as its bystander',
    from: '      if (passedOnRetry(id)) continue;',
    to: '',
    expect: ['A19', 'A21'],
    keepGreen: ['A12', 'A18', 'A20'],
  },
  {
    id: 'M46',
    what: 'the retry rule is widened from the RUN to the PULL, so a real ejection of a pull that once passed on retry owns nothing',
    from: '      if (passedOnRetry(id)) continue;',
    to: '      if ([...runs].some(passedOnRetry)) continue;',
    expect: ['A20'],
    keepGreen: ['A12', 'A19'],
  },
  {
    id: 'M17',
    what: 'the anchor lookup goes back to selecting `open` + `finding`, so a GRADED anchor is invisible and every further ejection files another one',
    from: [
      '  const ANCHOR_QUERIES = [',
      "    { state: 'all', labels: ANCHOR_IDENTITY_LABEL, firstMatchWins: false, adopts: false },",
      "    { state: 'open', firstMatchWins: true, adopts: true },",
      '  ];',
    ].join('\n'),
    to: [
      '  const ANCHOR_QUERIES = [',
      "    { state: 'open', labels: ANCHOR_LABEL, firstMatchWins: true, adopts: false },",
      '  ];',
    ].join('\n'),
    expect: ['A14', 'A15', 'A16', 'A17'],
    // A1 has no prior anchor at all and A2's anchor still carries `finding`, so
    // both are found either way. They are the controls that make the four reds
    // above a reading of the GRADED and CLOSED cases rather than of a lookup
    // that simply stopped finding anything.
    keepGreen: ['A1', 'A2'],
  },
  {
    id: 'M18',
    what: 'a closed-as-duplicate chain stops being recognised, so the workflow files the anchor that will be closed as a duplicate in turn',
    from: '  if (closedAsDuplicate) {',
    to: '  if (false) {',
    expect: ['A16'],
    keepGreen: ['A14', 'A17'],
  },
  {
    id: 'M19',
    what: 'a regression anchor stops naming the closed anchor it regressed from, so the previous answer is lost',
    from: [
      '  const priorAnchor = resolvedBefore && (!existing || existing.number > resolvedBefore.number)',
      '    ? resolvedBefore',
      '    : null;',
    ].join('\n'),
    to: '  const priorAnchor = null;',
    expect: ['A17'],
    keepGreen: ['A1', 'A14', 'A16'],
  },
  {
    id: 'M13',
    what: 'the redelivery guard stops returning, so a repeated delivery re-posts and double-counts its own signature',
    from: "  core.info('triage comment for this run already exists \u2014 skipping.');\n  return;",
    to: "  core.info('triage comment for this run already exists \u2014 skipping.');",
    expect: ['A5'],
  },
  {
    id: 'M17',
    what: 'the timeout-vs-assertion rule silently loses its "load/timing" half',
    from: '\u8d1f\u8f7d/\u65f6\u5e8f',
    to: '',
    expect: ['E1'],
    // A1 files an anchor from the same triage comment but never reads the
    // guidance prose -- the control that proves this mutation is caught by
    // the new prose assertion, not by every scenario reacting to any change.
    keepGreen: ['A1'],
  },
  {
    id: 'M18',
    what: 'the named exception silently loses the phrase identifying its own object -- the experiment\'s own validity premise',
    from: '\u5b9e\u9a8c\u81ea\u8eab\u7684\u6709\u6548\u6027\u524d\u63d0',
    to: '',
    expect: ['E1'],
    keepGreen: ['A1'],
  },
  {
    id: 'M19',
    what: 'the boundary sentence -- this only changes how a red is read, not which tests may be re-queued -- silently drops',
    from: '\u540e\u8005\u7531\u522b\u5904\u7ba1',
    to: '',
    expect: ['E1'],
    keepGreen: ['A1'],
  },
  // ── limb (3) ──────────────────────────────────────────────────────────
  {
    id: 'M20',
    what: 'the job-RECORD leg is dropped, so a cancelled job with no runner and no steps is no longer infra:no-runner',
    from: "  if (noRunnerByRecord(j)) { noRunner.push({ job: j, via: 'record' }); continue; }",
    to: '',
    expect: ['N1', 'N2'],
    keepGreen: ['N5'],
  },
  {
    id: 'M21',
    what: 'an aggregate red is excused by ANY no-runner job, not one of its own shard family',
    from: '    && noRunnerNames.some((n) => n.startsWith(`${j.name} (`));',
    to: '    && noRunner.length > 0;',
    expect: ['N9'],
    keepGreen: ['N1', 'N2'],
  },
  {
    id: 'M22',
    what: 'a no-runner job anywhere makes the build infra:no-runner, so a REAL failure beside it earns a re-queue',
    from: 'const infraOnly = noRunner.length > 0 && unexplained.length === 0;',
    to: 'const infraOnly = noRunner.length > 0;',
    expect: ['N6', 'N9'],
    keepGreen: ['N5', 'N1'],
  },
  {
    id: 'M23',
    what: 'the budget stops being keyed on the head, so ANY earlier no-runner marker on the PR spends it',
    from: 'mm[2] === prHead && ',
    to: '',
    expect: ['N4'],
    keepGreen: ['N3'],
  },
  {
    id: 'M24',
    what: 'an earlier no-runner red on the same head is not counted, so the same head is re-queued again and again',
    from: 'priorRuns.add(mm[3]);',
    to: 'void mm;',
    expect: ['N3'],
    keepGreen: ['N4'],
  },
  {
    id: 'M25',
    what: 'an unreadable comment listing stops being `unknown` (the script then reads the absent listing as if it were there)',
    from: '  } else if (prComments === null) {',
    to: '  } else if (false) {',
    expect: ['N8'],
    keepGreen: ['N1'],
  },
  {
    id: 'M26',
    what: 'the "not acquired by Runner" annotation is no longer consulted',
    from: "NO_RUNNER_ANNOTATION.test(String(a?.message ?? ''))",
    to: 'false',
    expect: ['N7'],
    keepGreen: ['N1'],
  },
  {
    id: 'M27',
    what: 'the per-head marker is no longer written, so a second no-runner red on the head cannot be recognised',
    from: '  ...(noRunnerMarker ? [noRunnerMarker] : []),',
    to: '',
    expect: ['N1', 'N3'],
    keepGreen: ['N5'],
  },
  {
    id: 'M28',
    what: 'the script grows an enqueue call -- an act this workflow holds no credential for, so it must fail the battery as unmodelled',
    from: 'const noRunnerMarker = infraOnly && prHead',
    to: "if (infraOnly) await github.graphql('mutation { enqueuePullRequest }');\nconst noRunnerMarker = infraOnly && prHead",
    expect: ['N1'],
    keepGreen: ['N5'],
  },
  // ── limb (4) ──────────────────────────────────────────────────────────
  {
    id: 'M29',
    what: 'the pull\'s files are never compared, so a failing package the pull DID change reads unrelated',
    from: "const touched = dirs.filter((d) => d === '' || paths.some((p) => p === d || p.startsWith(`${d}/`)));",
    to: "const touched = dirs.filter((d) => d === '');",
    expect: ['U2', 'U3', 'U9'],
    keepGreen: ['U1', 'U5'],
  },
  {
    id: 'M30',
    what: 'a path PREFIX is taken for a directory, so a sibling package sharing the prefix counts as touched',
    from: 'p.startsWith(`${d}/`)',
    to: 'p.startsWith(d)',
    expect: ['U10'],
    keepGreen: ['U1', 'U2'],
  },
  {
    id: 'M31',
    what: 'the workspace root stops counting as touched, so a root task\'s red reads unrelated',
    from: "dirs.filter((d) => d === '' || paths",
    to: 'dirs.filter((d) => paths',
    expect: ['U5'],
    keepGreen: ['U1', 'U2'],
  },
  {
    id: 'M32',
    what: 'a failing job no turbo annotation places is waved through instead of keeping the build failure',
    from: 'if (unplaceable || dirs.length === 0) unplaced.push(',
    to: 'if (false) unplaced.push(',
    expect: ['U4', 'N5'],
    keepGreen: ['U1', 'U2'],
  },
  {
    id: 'M33',
    what: 'ANY cancelled job is excused, not only one the platform recorded as a fail-fast sibling',
    from: "(j.conclusion === 'cancelled' && failFast.includes(j))",
    to: "j.conclusion === 'cancelled'",
    expect: ['U6'],
    keepGreen: ['U1'],
  },
  {
    id: 'M34',
    what: 'a truncated file listing is taken as the whole one',
    from: 'prChangedFiles !== null && listed.length === prChangedFiles',
    to: 'true',
    expect: ['U7'],
    keepGreen: ['U1'],
  },
  {
    id: 'M35',
    what: 'a rename\'s OLD path is dropped, so moving a file out of the failing package reads as untouched',
    from: '[f.filename, f.previous_filename]',
    to: '[f.filename]',
    expect: ['U9'],
    keepGreen: ['U1', 'U2'],
  },
  {
    id: 'M36',
    what: 'the class marker is no longer written, so a reader finds no head and no class on a non-runner red',
    from: '  ...(classMarker ? [classMarker] : []),',
    to: '',
    expect: ['U1', 'U2', 'N5'],
    keepGreen: ['N1'],
  },
  {
    id: 'M37',
    what: 'an aggregate red is accounted for by ANY placed shard, not one of its own family',
    from: 'placedNames.some((n) => n.startsWith(`${j.name} (`))',
    to: 'placedNames.length > 0',
    expect: ['U11'],
    keepGreen: ['U1'],
  },
  {
    id: 'M38',
    what: 'the class marker is written when the head was never read',
    from: 'const classMarker = !infraOnly && prHead',
    to: 'const classMarker = !infraOnly',
    expect: ['U8'],
    keepGreen: ['U1', 'N1'],
  },
  {
    id: 'M39',
    what: 'an infra:no-runner comment also gets a class marker, so it carries two of the family',
    from: 'const classMarker = !infraOnly && prHead',
    to: 'const classMarker = prHead',
    expect: ['N1'],
    keepGreen: ['U1', 'N5'],
  },
  {
    id: 'M40',
    what: 'the per-step error cap is ignored, so a record GitHub may have truncated is read as complete',
    from: 'errorCount >= STEP_ERROR_CAP || ',
    to: '',
    expect: ['U13'],
    keepGreen: ['U1', 'U14', 'U15'],
  },
  {
    id: 'M41',
    what: 'the per-job annotation cap (and the full page) is ignored',
    from: ' || anns.length >= Math.min(JOB_ANNOTATION_CAP, ANNOTATION_PAGE)',
    to: '',
    expect: ['U15'],
    keepGreen: ['U1', 'U13', 'U14'],
  },
  {
    id: 'M42',
    what: 'the read stops asking for a full page, so the endpoint\'s default 30 hides the job cap',
    from: 'check_run_id: checkRunId, per_page: ANNOTATION_PAGE,',
    to: 'check_run_id: checkRunId,',
    expect: ['U15'],
    keepGreen: ['U1', 'U13'],
  },
  {
    id: 'M43',
    what: 'the step cap is off by one: a record AT the cap reads complete',
    from: 'errorCount >= STEP_ERROR_CAP',
    to: 'errorCount > STEP_ERROR_CAP',
    expect: ['U13'],
    keepGreen: ['U1', 'U14'],
  },
  {
    id: 'M44',
    what: 'DIR may span a line break again, so a multi-line message places a package nobody ran',
    from: '[^)\\r\\n]*',
    to: '[^)]*',
    expect: ['U16'],
    keepGreen: ['U1'],
  },
];

// Returned by `selfTest()` only after its verdict is printed. The dispatch
// refuses anything else: a `return` that leaves the function above that line
// prints nothing and still exits 0 — a self-test that never finished, reported
// as one that passed (#13798).
const SELF_TEST_VERDICT = 'check-merge-queue-triage-outcome self-test reached its verdict';

async function selfTest() {
  // The battery ledger this self-test's floor is evaluated against (#13489).
  // `battery()` opens a battery; every assertion below is attributed to the one
  // most recently opened, so a section that stops running stops registering and
  // names ITSELF at the floor rather than going quiet.
  const batterySeen = new Map();
  let openBattery = null;
  const battery = (name) => {
    openBattery = name;
  };
  const registerCase = () => {
    const b = openBattery ?? UNATTRIBUTED_BATTERY;
    batterySeen.set(b, (batterySeen.get(b) ?? 0) + 1);
  };

  const root = repoRoot();
  const { source, problems } = extractScript(root);
  if (problems.length > 0) {
    reportProblems(problems);
    process.exit(1);
  }

  const failures = [];
  let checked = 0;
  const assert = (cond, msg) => { registerCase(); checked++; if (!cond) failures.push(msg); };

  // 1. The unmutated shipped script must be green -- otherwise every red below
  //    proves nothing about the mutation.
  battery('1. The unmutated shipped script must be green -- otherwise every red below');
  const clean = await judge(source, root);
  assert(clean.failures.length === 0,
    `the shipped script is green before any mutation, got: ${clean.failures.map((f) => `[${f.id}] ${f.message}`).join(' | ')}`);

  // 2. Every mutation must be REACHED and must turn the battery red, in the
  //    scenarios it names.
  battery('2. Every mutation must be REACHED and must turn the battery red, in the');
  for (const m of MUTATIONS) {
    assert(source.includes(m.from), `${m.id}: its anchor is present in the shipped script (a no-op mutation proves nothing)`);
    if (!source.includes(m.from)) continue;
    const mutated = source.replace(m.from, m.to);
    assert(mutated !== source, `${m.id}: the substitution changed the source`);
    const red = await judge(mutated, root);
    assert(red.failures.length > 0, `${m.id}: ${m.what} -- the battery goes RED`);
    for (const id of m.expect) {
      assert(red.failures.some((f) => f.id === id),
        `${m.id}: scenario ${id} is one of the ones that catches it, got [${[...new Set(red.failures.map((f) => f.id))].join(', ')}]`);
    }
    // The dual. A scenario named here must survive the mutation untouched --
    // that is what makes its GREEN a reading rather than an absence, and it is
    // the only assertion that can fail a detector which simply reds on
    // everything.
    battery('The dual. A scenario named here must survive the mutation untouched');
    for (const id of m.keepGreen ?? []) {
      assert(!red.failures.some((f) => f.id === id),
        `${m.id}: scenario ${id} must NOT move -- it is the control for this mutation, `
          + `got failures [${red.failures.filter((f) => f.id === id).map((f) => f.message).join(' | ')}]`);
    }
  }

  // 3. A script that does not compile is caught before any scenario runs.
  battery('3. A script that does not compile is caught before any scenario runs.');
  const broken = await judge(`${source}\nconst github = 1;`, root);
  assert(broken.failures.length === 1 && broken.failures[0].id === 'C0', 'a non-compiling script is reported as C0, once');

  // 4. Missing input is a failure, never a pass (#4690).
  battery('4. Missing input is a failure, never a pass (#4690).');
  const gone = extractScript(join(root, 'scripts'));
  assert(gone.source === null && gone.problems.length === 1, 'a missing workflow file is an input problem, not a pass');

  // 5. The corpus is the evidence. A fixture that quietly vanished would leave
  //    every extraction scenario asserting over an empty string.
  battery('5. The corpus is the evidence. A fixture that quietly vanished would leave');
  for (const name of [
    'plugin-dev-timeout.job-log.txt', 'plugin-dev-assertion.job-log.txt', 'incident-32333709633-published-excerpt.job-log.txt',
    'run-37374282440.jobs.json', 'run-37371558473.jobs.json', 'check-run-111979038621.annotations.json',
    'run-47523955190.jobs.json', 'run-47523955190.annotations.json', 'pr-39796.files.json',
  ]) {
    assert(existsSync(join(root, FIXTURES, name)), `corpus: ${FIXTURES}/${name} exists`);
  }
  const timeoutFixture = fixture(root, 'plugin-dev-timeout.job-log.txt');
  const assertionFixture = fixture(root, 'plugin-dev-assertion.job-log.txt');
  assert(timeoutFixture.includes('Error: Test timed out in 1ms.'), 'corpus: the timeout capture really carries a timeout');
  assert(assertionFixture.includes('AssertionError: SecurityPlugin.init() ran: expected false to be true'),
    'corpus: the assertion capture really carries the assertion #10112 measured');
  const failOf = (t) => t.split('\n').find((l) => / FAIL  src\//.test(l));
  assert(failOf(timeoutFixture) === failOf(assertionFixture),
    'corpus: the two captures share a byte-identical FAIL line -- that identity IS the defect limb (1) exists for');
  // Limb (3)'s corpus must keep carrying the shape it is evidence of: a job
  // that ended `cancelled` with no runner and no steps, and the platform's own
  // annotation for it. A recapture that lost either would leave N1/N2/N7
  // asserting over a world that no longer exhibits the outage.
  const shard56 = jobsFixture(root, 37374282440).find((j) => j.name === 'Test Core (5/6)');
  assert(shard56?.conclusion === 'cancelled' && shard56?.runner_name === '' && shard56?.steps?.length === 0,
    'corpus: run 37374282440 still records `Test Core (5/6)` as cancelled with no runner and no steps');
  assert(JSON.parse(fixture(root, 'check-run-111979038621.annotations.json'))
    .some((a) => /not acquired by Runner/.test(a.message)),
  'corpus: the captured annotation still carries the platform\'s "not acquired by Runner" message');
  // Limb (4)'s corpus must keep carrying what U1 is evidence of: the failing
  // shard's turbo annotation naming plugin-dev, its fail-fast siblings, and a
  // pull whose files leave plugin-dev untouched.
  const redAnn = JSON.parse(fixture(root, 'run-47523955190.annotations.json'));
  assert((redAnn['145687017663'] ?? []).some((a) => /^command \(\/home\/runner\/work\/objectstack\/objectstack\/packages\/plugins\/plugin-dev\) .* exited \(1\)$/.test(a.message)),
    'corpus: run 47523955190\'s failing shard still carries turbo\'s own `command (…plugin-dev) … exited (1)` annotation');
  assert(['145687017637', '145687017717', '145687017749'].every((id) => (redAnn[id] ?? []).some((a) => /^The strategy configuration was canceled because /.test(a.message))),
    'corpus: its three cancelled siblings still carry the platform\'s fail-fast annotation');
  const pr39796 = JSON.parse(fixture(root, 'pr-39796.files.json'));
  assert(pr39796.files.length === pr39796.changed_files && !pr39796.files.some((f) => f.filename.startsWith('packages/plugins/plugin-dev/')),
    'corpus: PR #39796\'s file list is whole and leaves packages/plugins/plugin-dev untouched');

  // 6. Wiring. A check nobody runs is the #4449 shape this repo keeps paying for.
  battery('6. Wiring. A check nobody runs is the #4449 shape this repo keeps paying for.');
  const lint = join(root, '.github', 'workflows', 'lint.yml');
  assert(existsSync(lint), 'wiring: .github/workflows/lint.yml exists -- it is where this check runs');
  if (existsSync(lint)) {
    const body = readFileSync(lint, 'utf8');
    assert(body.includes(SELF), `wiring: lint.yml still invokes ${SELF}`);
    assert(body.includes(`${SELF} --self-test`), 'wiring: lint.yml runs the --self-test half too');
  }
  // The class marker's ONE reader regex lives in the workflow header, which is
  // where readers are told to take it from; the scenarios read with the same
  // regex, so a header that drifted from the shipped marker reds here.
  assert(readFileSync(join(root, WORKFLOW), 'utf8').includes(`#     ${CLASS_MARK.source}`),
    'wiring: the workflow header documents the class-marker regex verbatim');

  // ── The floor: every declared battery RAN, and ran its cases (#13489) ───
  //
  // Evaluated after every battery has had its chance and BEFORE the verdict, so
  // the success line below can only be printed by a run in which the set of
  // batteries that registered assertions EQUALS the set declared. A set
  // difference names WHICH battery stopped; a count says only that something did.
  const floorFailure = (message) => {
    failures.push(message);
  };
  const declaredBatteries = Object.keys(SELF_TEST_BATTERIES);
  let floorBreached = false;
  if (declaredBatteries.length < SELF_TEST_BATTERY_FLOOR) {
    floorBreached = true;
    floorFailure(
      `SELF_TEST_BATTERIES declares ${declaredBatteries.length} batteries, below the pinned ` +
        `${SELF_TEST_BATTERY_FLOOR} — a battery deleted from the roster takes its own floor with it.`,
    );
  }
  for (const [name, count] of batterySeen) {
    if (declaredBatteries.includes(name)) continue;
    floorBreached = true;
    floorFailure(
      `self-test battery "${name}" registered ${count} case(s) but is not declared in ` +
        'SELF_TEST_BATTERIES — an assertion attributed to no declared battery is one nothing floors.',
    );
  }
  for (const name of declaredBatteries) {
    const count = batterySeen.get(name) ?? 0;
    if (count >= SELF_TEST_BATTERIES[name]) continue;
    floorBreached = true;
    floorFailure(
      count === 0
        ? `self-test battery "${name}" DID NOT RUN — 0 cases registered, ${SELF_TEST_BATTERIES[name]} pinned. ` +
          'The verdict below would have claimed those cases hold.'
        : `self-test battery "${name}" registered ${count} case(s), below its pinned floor of ` +
          `${SELF_TEST_BATTERIES[name]} — cases that used to run no longer do.`,
    );
  }
  if (floorBreached) {
    floorFailure(
      'A battery at or below its floor means cases STOPPED RUNNING — the battery is the bug, not the ' +
        'number. Find what stopped registering (an early return, a deleted block, a guard that now ' +
        'skips) and restore it.',
    );
  }

  if (failures.length) {
    console.error(`✗ check-merge-queue-triage-outcome --self-test -- ${failures.length} failure(s)\n`);
    for (const f of failures) console.error(`  • ${f}`);
    process.exit(1);
  }
  console.log(
    `✓ check-merge-queue-triage-outcome --self-test: ${checked} assertions, `
      + `${MUTATIONS.length} mutations of the shipped script each driven to red.`,
  );

  return SELF_TEST_VERDICT;
}

// The CLI dispatch is guarded so that IMPORTING this module is inert: the
// reverse-verification route needs `extractScript` / `judge` pointed at another
// tree, and a module that ran its gate on import would silently judge THIS repo
// instead and print a pass about the wrong subject.
if (isEntrypoint(import.meta.url)) {
  if (process.argv.includes('--self-test')) {
      if ((await selfTest()) !== SELF_TEST_VERDICT) {
          console.error(
              '\n✗ check-merge-queue-triage-outcome self-test: selfTest() returned without reaching its verdict,\n'
                  + 'so no success line was printed. Exiting 0 here would report a self-test\n'
                  + 'that never finished as a self-test that passed.\n',
          );
          process.exit(1);
      }
  }
  else if (process.argv.includes('--list')) list();
  else await main();
}
