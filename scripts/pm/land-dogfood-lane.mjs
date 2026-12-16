// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * land-dogfood-lane — what `label-write.mjs --land` reads to judge a breaking or narrowing pull: the conclusion of the
 * opt-in dogfood lane on the pull's head, and whether the pull edits that lane. Nothing else lives here; the markers
 * that put a pull under the gate, the gate's place in the fold and its refusal line stay in `label-write.mjs`
 * (`landDogfoodGate`), which calls this file. `node scripts/pm/label-write.mjs --self-test` drives every landing
 * function below against its fake board; this file's own `--self-test` is the literal pin ("The literals stand in the
 * workflow" below) and the matrix pin ("The lane slices the battery as the queue does" below), and nothing else.
 *
 * ## The contract it reads (maintainer ruling 7269391948, letter D, 「云端流水线代跑」)
 *
 * A breaking change, once labelled, has the real-app regression run by a CI runner, and the landing door reads that
 * result. The runner is `.github/workflows/dogfood-optin.yml`, whose header is the authority on the lane; the three
 * literals below are that header's "What the door reads" table, and a rename there is a rename here, in one pull:
 *
 *   label    `needs:dogfood-battery` — the owning seat hangs it by hand on the head it means to land.
 *   check    `Dogfood battery (opt-in)` — the lane's aggregate job. `success` means every shard of the lane's matrix
 *            ran on this head and each one attested that every step was green.
 *
 * ## Two questions, both fail-closed
 *
 *   edits    does the pull's own file list change the lane's workflow? A `pull_request` run takes its workflow from the
 *            pull's own merge commit, so a pull that edits the lane publishes whatever that edit says under the lane's
 *            name: it cannot certify itself. Asked FIRST, of every page of `GET /pulls/{n}/files`, by `filename` and
 *            by `previous_filename` (a rename away is a change). A listing shorter than the pull's own `changed_files`
 *            is TRUNCATED and refuses: a file the door has not seen is not known to be another file.
 *   success  is there a COMPLETED check run of that name, by GitHub Actions, with conclusion `success`, on the head
 *            sha? ⛔ Never "what does the newest run say": every `pull_request` event starts a run, and a run whose
 *            label guard says no (an unrelated label added later) publishes the same name as `skipped` on the same
 *            head. Any success on the head is the proof; no success on it — none at all, only skipped, a failure, a
 *            cancelled run, one still in progress, a success on an OLDER head — is a refusal that says to add the
 *            label and wait. `filter=all` is asked for, so a re-run's earlier attempts are listed too.
 *
 * A read the platform did not answer (`doCall`'s verdict other than `ok`) comes back `unread: true`: the fold exits 3
 * on it (PREREQUISITE, NOT MEASURED), never 2. Every other miss is a judged refusal.
 *
 * ## The literals stand in the workflow (`--self-test`)
 *
 * The three literals are copies of what the workflow spells, and a rename on one side only refuses every marked pull
 * at `--land` (fail-closed, but every breaking landing stops). `dogfoodLaneLiteralDrift` reads the workflow and names
 * each place a literal no longer stands where the lane uses it: the label in BOTH limbs of every job's `if:` guard
 * (`contains(...labels.*.name, …)` and `github.event.label.name == …`; a job without the guard would also run on every
 * pull, which the opt-in ruling forbids) and in the workflow's `concurrency.group`; the check as the `name:` of exactly
 * one job; the workflow at its path. The self-test runs it on the live file (no drift) and on mutated copies of it
 * (each drift named). It does not compare the shard steps with `ci.yml`'s `dogfood` job; the next section pins the one
 * part of that copy that has a single right answer.
 *
 * ## The lane slices the battery as the queue does (`--self-test`)
 *
 * The lane's shard steps are a copy of `ci.yml`'s `dogfood` job (the workflow header's "Drift"), and the part of the copy
 * that went stale once is the slicing: the queue moved to four shards and the lane kept three, so each opt-in shard
 * carried a third of the battery and reached its job cap. `dogfoodLaneMatrixDrift` holds it equal, both halves:
 *
 *   matrix   the lane's `shard` matrix equals the queue's `dogfood` matrix, both read through
 *            `scripts/ci-shard-matrix.mjs` (the one reader of a shard matrix; no size is spelled in this file);
 *   slice    each job hands the slice to the battery as `OS_TEST_SHARD="${{ matrix.shard }}/N"` with N its own matrix
 *            size — a spelling the queue no longer uses is drift too, because the copy then slices differently;
 *   count    every other spelling of N in the lane — the shard job's name, the credential's `--total` and artifact name,
 *            the verdict's roster loop, its credential file names and its success line — is the matrix size. A verdict
 *            whose roster is shorter than the matrix passes a battery with a shard it never counted.
 *
 * The self-test reads the live pair (no drift) and mutated copies of it, among them the lane put back to three shards.
 */

import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { CI_WORKFLOW, readShardMatrix } from '../ci-shard-matrix.mjs';
import { isEntrypoint } from '../invoked-as.mjs';

/** The label that starts the lane on a pull (the workflow's two-limb guard reads this literal). */
export const DOGFOOD_LANE_LABEL = 'needs:dogfood-battery';
/** The aggregate check run the door reads, by name, on the head sha. ⛔ Not a shard's name, and not the required `Dogfood Regression Gate`. */
export const DOGFOOD_LANE_CHECK = 'Dogfood battery (opt-in)';
/** The lane's workflow file: a pull whose file list changes it may not be certified by it. */
export const DOGFOOD_LANE_WORKFLOW = '.github/workflows/dogfood-optin.yml';
/** The app whose check runs are the lane's (measured on the lane's first labelled run: `app.slug`). */
export const DOGFOOD_LANE_APP = 'github-actions';
/** How many 100-row pages of check runs of that name the door reads on one head before it calls the listing TRUNCATED. */
export const DOGFOOD_LANE_CHECK_PAGE_CAP = 10;
/** How many 100-row pages of the pull's files the door reads: GitHub lists at most 3000 files of a pull. */
export const DOGFOOD_LANE_FILES_PAGE_CAP = 30;

/** What clears a missing proof, as the refusal prints it. Pure. */
export function dogfoodLaneClear(head) {
  return `add the label \`${DOGFOOD_LANE_LABEL}\` to the pull, wait for the check run \`${DOGFOOD_LANE_CHECK}\` to conclude \`success\` on head ${head ? `\`${head}\`` : '(the pull\'s current head)'}, then land again`;
}

/**
 * The file-list question, over rows shaped as `GET /pulls/{n}/files` answers them: the rows that change the lane's
 * workflow, by its current or its previous name. Pure.
 *
 * @returns {{ touched: boolean, rows: { filename: string, status: string|null }[] }}
 */
export function dogfoodLaneFilesVerdict(files) {
  const rows = (Array.isArray(files) ? files : [])
    .filter((f) => f?.filename === DOGFOOD_LANE_WORKFLOW || f?.previous_filename === DOGFOOD_LANE_WORKFLOW)
    .map((f) => ({ filename: String(f.filename), status: typeof f.status === 'string' ? f.status : null }));
  return { touched: rows.length > 0, rows };
}

/**
 * The check-run question, over rows shaped as `GET /commits/{sha}/check-runs` answers them: the FIRST row that is the
 * lane's own success on `head`, or none, with the conclusions of every row of that name on the head counted for the
 * refusal. A row on another sha, under another name or by another app is not the lane's and is not counted. Pure.
 *
 * @returns {{ success: { id: number|null, url: string|null }|null, seen: number, tally: string }}
 */
export function dogfoodLaneCheckVerdict(runs, head) {
  const sha = String(head ?? '').toLowerCase();
  const own = (Array.isArray(runs) ? runs : []).filter(
    (r) => r?.name === DOGFOOD_LANE_CHECK && String(r?.head_sha ?? '').toLowerCase() === sha && r?.app?.slug === DOGFOOD_LANE_APP,
  );
  const hit = own.find((r) => r.status === 'completed' && r.conclusion === 'success') ?? null;
  const counts = new Map();
  for (const r of own) {
    const word = r.status === 'completed' ? String(r.conclusion ?? 'no conclusion') : String(r.status ?? 'no status');
    counts.set(word, (counts.get(word) ?? 0) + 1);
  }
  return {
    success: hit === null ? null : { id: typeof hit.id === 'number' ? hit.id : null, url: typeof hit.html_url === 'string' ? hit.html_url : null },
    seen: own.length,
    tally: [...counts].map(([word, n]) => `${word} ×${n}`).join(', '),
  };
}

/**
 * Both questions, asked of the platform through the caller's `doCall` (`label-write.mjs`' counted, classified read).
 * `pull` is the `GET /pulls/{n}` answer the caller already holds: its `head.sha` and `changed_files` are read, nothing
 * is fetched twice.
 *
 * @returns {Promise<{ ok: true, head: string, check: { id: number|null, url: string|null }, seen: number, tally: string } | { ok: false, why: string, clear: string, head?: string, seen?: number, tally?: string, selfCertifying?: true, unread?: true }>}
 */
export async function readDogfoodLane({ repo, issue, pull, doCall }) {
  const head = String(pull?.head?.sha ?? '').toLowerCase();
  if (!/^[0-9a-f]{40}$/u.test(head)) return { ok: false, why: 'the pull read carries no full head sha', clear: 'land again once the pull reads whole' };
  const unread = (what, r) => ({ ok: false, head, why: `${what} did not read (${r.call} -> HTTP ${r.status}, ${r.verdict}) — NOT MEASURED`, clear: `land again once it reads; a missing proof is cleared this way: ${dogfoodLaneClear(head)}`, unread: true });

  // ── edits: the pull's own file list ──────────────────────────────────────
  const declared = Number.isInteger(pull?.changed_files) ? pull.changed_files : null;
  if (declared === null) return { ok: false, head, why: 'the pull read carries no `changed_files` count, so its file list cannot be known whole', clear: 'land again once the pull reads whole' };
  const files = [];
  for (let page = 1; page <= DOGFOOD_LANE_FILES_PAGE_CAP; page += 1) {
    const listed = await doCall('pull-files-list', `/repos/${repo}/pulls/${issue}/files?per_page=100&page=${page}`, {});
    if (listed.verdict !== 'ok') return unread('the pull\'s file list', listed);
    if (!Array.isArray(listed.json)) return { ok: false, head, why: `the pull's file list answered no list on page ${page}`, clear: 'land again once the pull\'s files read' };
    files.push(...listed.json);
    if (listed.json.length < 100) break;
  }
  const edits = dogfoodLaneFilesVerdict(files);
  if (edits.touched) {
    return {
      ok: false,
      head,
      selfCertifying: true,
      why: `this pull changes \`${DOGFOOD_LANE_WORKFLOW}\` (${edits.rows.map((r) => `${r.status ?? 'changed'}: \`${r.filename}\``).join(', ')}), the workflow that publishes \`${DOGFOOD_LANE_CHECK}\`, so a run on its head is a run of its own edit and proves nothing about the battery — a pull may not certify itself with a lane it edits`,
      clear: `land the change to \`${DOGFOOD_LANE_WORKFLOW}\` on its own, in a pull that is neither breaking nor narrowing, then bring this pull's head up to it and ${dogfoodLaneClear(null)}`,
    };
  }
  if (files.length < declared) {
    return { ok: false, head, why: `the pull's file list read ${files.length} of its ${declared} changed file(s) — a TRUNCATED listing, so whether it changes \`${DOGFOOD_LANE_WORKFLOW}\` is unknown`, clear: 'report it to the maintainer: this gate lands nothing whose file list it has not read whole' };
  }

  // ── success: a check run of the lane's name on the head ──────────────────
  const runs = [];
  let truncated = false;
  for (let page = 1; ; page += 1) {
    if (page > DOGFOOD_LANE_CHECK_PAGE_CAP) {
      truncated = true;
      break;
    }
    const listed = await doCall('check-runs-list', `/repos/${repo}/commits/${head}/check-runs?check_name=${encodeURIComponent(DOGFOOD_LANE_CHECK)}&filter=all&per_page=100&page=${page}`, {});
    if (listed.verdict !== 'ok') return unread(`the check runs on head \`${head}\``, listed);
    if (!Array.isArray(listed.json?.check_runs)) return { ok: false, head, why: `the check runs on head \`${head}\` answered no list on page ${page}`, clear: 'land again once the check runs read' };
    runs.push(...listed.json.check_runs);
    // Any success on the head is the proof: the later pages cannot take it back.
    if (dogfoodLaneCheckVerdict(runs, head).success !== null || listed.json.check_runs.length < 100) break;
  }
  const verdict = dogfoodLaneCheckVerdict(runs, head);
  if (verdict.success !== null) return { ok: true, head, check: verdict.success, seen: verdict.seen, tally: verdict.tally };
  const found = verdict.seen === 0 ? `no check run named \`${DOGFOOD_LANE_CHECK}\` by ${DOGFOOD_LANE_APP} is on head \`${head}\`` : `none of the ${verdict.seen} check run(s) named \`${DOGFOOD_LANE_CHECK}\` on head \`${head}\` concluded \`success\` (${verdict.tally})`;
  return {
    ok: false,
    head,
    seen: verdict.seen,
    tally: verdict.tally,
    why: `${found}${truncated ? `, and the listing is still full after ${DOGFOOD_LANE_CHECK_PAGE_CAP} pages of 100 (TRUNCATED)` : ''} — the battery is not proven on this head; a success on an older head, a skipped run and a run still in progress are not a proof`,
    clear: dogfoodLaneClear(head),
  };
}

// ---------------------------------------------------------------------------
// The literals stand in the workflow — see the header section of that name.
// ---------------------------------------------------------------------------

/** The repository root, two levels above this file. */
const ROOT = fileURLToPath(new URL('../../', import.meta.url));

/**
 * Where the three literals stand in the lane's workflow text. `text === null` is an absent file. Parses with the root
 * `yaml` dependency, imported here only, so the landing door never loads it.
 *
 * @returns {Promise<{ jobs: number, drift: string[] }>} `drift` empty = every literal stands where the lane uses it.
 */
export async function dogfoodLaneLiteralDrift(text) {
  if (text === null) return { jobs: 0, drift: [`\`${DOGFOOD_LANE_WORKFLOW}\` is absent — the lane's workflow is not at the path the door names`] };
  let doc;
  try {
    doc = (await import('yaml')).parse(text);
  } catch (err) {
    return { jobs: 0, drift: [`\`${DOGFOOD_LANE_WORKFLOW}\` does not parse as YAML (${String(err?.message ?? err).split('\n')[0]})`] };
  }
  const jobs = doc?.jobs && typeof doc.jobs === 'object' ? Object.entries(doc.jobs) : [];
  if (jobs.length === 0) return { jobs: 0, drift: [`\`${DOGFOOD_LANE_WORKFLOW}\` declares no \`jobs:\` — nothing in it could publish \`${DOGFOOD_LANE_CHECK}\``] };
  const quoted = `'${DOGFOOD_LANE_LABEL}'`;
  const drift = [];
  for (const [id, job] of jobs) {
    const limbs = String(job?.if ?? '').split(quoted).length - 1;
    if (limbs < 2) drift.push(`job \`${id}\`'s \`if:\` names ${quoted} ${limbs} time(s), not in both limbs of the label guard — a label renamed on one side starts no run the door can read, and a job without the guard runs on every pull`);
  }
  const named = jobs.filter(([, job]) => job?.name === DOGFOOD_LANE_CHECK).map(([id]) => `\`${id}\``);
  if (named.length !== 1) drift.push(`${named.length} job(s) carry \`name: ${DOGFOOD_LANE_CHECK}\`${named.length ? ` (${named.join(', ')})` : ''}, not exactly one — the door reads that check run by name`);
  if (!String(doc?.concurrency?.group ?? '').includes(quoted)) drift.push(`the workflow's \`concurrency.group\` does not name ${quoted} — an unrelated label's run would share, and cancel, the labelled run's group`);
  return { jobs: jobs.length, drift };
}

/** The lane's workflow text at `root`, or null when the file is absent. */
export function readDogfoodLaneWorkflow(root = ROOT) {
  const path = join(root, DOGFOOD_LANE_WORKFLOW);
  return existsSync(path) ? readFileSync(path, 'utf8') : null;
}

// ---------------------------------------------------------------------------
// The lane slices the battery as the queue does — see the header section of that name.
// ---------------------------------------------------------------------------

/** The lane's shard job, in `DOGFOOD_LANE_WORKFLOW`. */
export const DOGFOOD_LANE_SHARD_JOB = 'shard';
/** The queue's dogfood shard job, in `ci.yml`, whose matrix the lane copies. */
export const DOGFOOD_QUEUE_SHARD_JOB = 'dogfood';

/** The slice as both jobs spell it; group 1 is N. */
const SLICE = /OS_TEST_SHARD="\$\{\{ matrix\.shard \}\}\/(\d+)"/g;

/** `ci.yml`'s text at `root`, or null when the file is absent. */
export function readQueueWorkflow(root = ROOT) {
  const path = join(root, CI_WORKFLOW);
  return existsSync(path) ? readFileSync(path, 'utf8') : null;
}

/**
 * Whether the lane slices the battery as the queue does: the matrix, the slice, and every spelling of the shard count
 * in the lane. `null` text is an absent file. Pure but for the `yaml` import (see `dogfoodLaneLiteralDrift`).
 *
 * @returns {Promise<{ lane: number|null, queue: number|null, drift: string[] }>} `drift` empty = the lane is the queue's slicing.
 */
export async function dogfoodLaneMatrixDrift(laneText, queueText) {
  const drift = [];
  const matrixOf = (text, job, source) => {
    if (text === null) {
      drift.push(`\`${source}\` is absent — the shard matrix of job \`${job}\` cannot be read`);
      return null;
    }
    try {
      return readShardMatrix(text, job, { source });
    } catch (err) {
      drift.push(String(err?.message ?? err));
      return null;
    }
  };
  const lane = matrixOf(laneText, DOGFOOD_LANE_SHARD_JOB, DOGFOOD_LANE_WORKFLOW);
  const queue = matrixOf(queueText, DOGFOOD_QUEUE_SHARD_JOB, CI_WORKFLOW);
  if (lane === null || queue === null) return { lane: lane?.total ?? null, queue: queue?.total ?? null, drift };

  if (JSON.stringify(lane.values) !== JSON.stringify(queue.values)) {
    drift.push(
      `the lane's \`${DOGFOOD_LANE_SHARD_JOB}\` matrix is [${lane.values.join(', ')}] (${lane.total} shards) but \`${CI_WORKFLOW}\`'s ` +
        `\`${DOGFOOD_QUEUE_SHARD_JOB}\` matrix is [${queue.values.join(', ')}] (${queue.total}) — each opt-in shard then runs a different ` +
        `slice of the battery than a queue shard does; resize the lane's matrix and every spelling of its count to the queue's`,
    );
  }

  const { parse } = await import('yaml');
  const jobsOf = (text, source) => {
    try {
      const jobs = parse(text)?.jobs;
      return jobs && typeof jobs === 'object' ? jobs : {};
    } catch (err) {
      drift.push(`\`${source}\` does not parse as YAML (${String(err?.message ?? err).split('\n')[0]})`);
      return {};
    }
  };
  const runOf = (job) => (Array.isArray(job?.steps) ? job.steps.map((st) => (typeof st?.run === 'string' ? st.run : '')).join('\n') : '');
  const laneJobs = jobsOf(laneText, DOGFOOD_LANE_WORKFLOW);
  const queueJobs = jobsOf(queueText, CI_WORKFLOW);

  // Slice: each job spells it once or more, and with its own matrix size.
  for (const [source, job, total] of [
    [DOGFOOD_LANE_WORKFLOW, laneJobs[DOGFOOD_LANE_SHARD_JOB], lane.total],
    [CI_WORKFLOW, queueJobs[DOGFOOD_QUEUE_SHARD_JOB], queue.total],
  ]) {
    const id = source === CI_WORKFLOW ? DOGFOOD_QUEUE_SHARD_JOB : DOGFOOD_LANE_SHARD_JOB;
    const found = [...runOf(job).matchAll(SLICE)].map((m) => Number(m[1]));
    if (found.length === 0) drift.push(`job \`${id}\` in \`${source}\` hands no \`OS_TEST_SHARD="\${{ matrix.shard }}/N"\` slice to the battery — the lane's copy of the slicing no longer matches the spelling both jobs used`);
    for (const n of found) if (n !== total) drift.push(`job \`${id}\` in \`${source}\` slices \`OS_TEST_SHARD\` as k/${n}, but its matrix is ${total} shards`);
  }

  // Count: every other spelling of the lane's N.
  const shardJob = laneJobs[DOGFOOD_LANE_SHARD_JOB] ?? {};
  const verdictEntry = Object.entries(laneJobs).find(([, job]) => job?.name === DOGFOOD_LANE_CHECK);
  const verdictRun = verdictEntry ? runOf(verdictEntry[1]) : '';
  const uploads = (Array.isArray(shardJob.steps) ? shardJob.steps : []).map((st) => String(st?.with?.name ?? '')).filter((n) => n.startsWith('shard-attest-')).join('\n');
  const places = [
    ["the shard job's `name:`", String(shardJob.name ?? ''), /\$\{\{ matrix\.shard \}\}\/(\d+)/g],
    ["the credential's `--total`", runOf(shardJob), /--total (\d+)/g],
    ["the credential's artifact name", uploads, /-of-(\d+)$/gm],
    ["the verdict's credential file names", verdictRun, /-of-(\d+)\.json/g],
    ["the verdict's missing-shard spelling", verdictRun, /\$k\/(\d+)/g],
    ["the verdict's success line", verdictRun, /(\d+) of \d+ shards/g, /\d+ of (\d+) shards/g],
  ];
  for (const [place, text, ...patterns] of places) {
    const found = patterns.flatMap((re) => [...text.matchAll(re)].map((m) => Number(m[1])));
    if (found.length === 0) drift.push(`${place} spells no shard count this pin can read — the spelling moved; extend the pin with it`);
    for (const n of found) if (n !== lane.total) drift.push(`${place}: ${n} shards, but the lane's matrix is ${lane.total}`);
  }
  const loop = /for k in ([0-9 ]+); do/.exec(verdictRun);
  if (!loop) drift.push("the verdict's roster spells no `for k in 1 … N; do` loop this pin can read — the spelling moved; extend the pin with it");
  else if (loop[1].trim().split(/\s+/).join(',') !== lane.values.join(',')) drift.push(`the verdict counts the credentials of shards ${loop[1].trim()}, but the lane's matrix is [${lane.values.join(', ')}] — a longer roster never passes, a shorter one passes a shard it never counted`);
  return { lane: lane.total, queue: queue.total, drift };
}

// ---------------------------------------------------------------------------
// Self-test: `node scripts/pm/land-dogfood-lane.mjs --self-test`. Shape copied from
// `scripts/check-agent-model-declared.mjs` (AGENTS.md, "Writing a `--self-test`"): a battery roster with floors, and
// a handshake flag the dispatch refuses without.
// ---------------------------------------------------------------------------

let selfTestReachedVerdict = false;

const SELF_TEST_BATTERIES = Object.freeze({
  'the live workflow': 1,
  'label pin': 3,
  'check pin': 2,
  'workflow pin': 3,
  'matrix pin': 9,
});
const SELF_TEST_BATTERY_FLOOR = 5;

async function selfTest() {
  let failed = 0;
  const seen = new Map();
  const t = (battery, label, ok, detail = '') => {
    seen.set(battery, (seen.get(battery) ?? 0) + 1);
    if (ok) console.log(`  ✓ ${label}`);
    else {
      failed += 1;
      console.error(`  ✗ ${label}${detail ? ` — ${detail}` : ''}`);
    }
  };
  const live = readDogfoodLaneWorkflow();
  const liveRead = await dogfoodLaneLiteralDrift(live);
  t('the live workflow', `⭐ the live \`${DOGFOOD_LANE_WORKFLOW}\` reads with no drift, over at least two jobs (shard and verdict)`, live !== null && liveRead.jobs >= 2 && liveRead.drift.length === 0, JSON.stringify(liveRead));
  const text = live ?? '';
  // Each mutation is checked to have changed the text: a replace that matched nothing would test the live file again.
  const mutated = async (battery, label, from, to, want, { all = false } = {}) => {
    const copy = all ? text.split(from).join(to) : text.replace(from, to);
    if (copy === text) return t(battery, label, false, `the mutation matched nothing: ${JSON.stringify(from)}`);
    const { drift } = await dogfoodLaneLiteralDrift(copy);
    t(battery, label, drift.some((d) => d.includes(want)), JSON.stringify(drift));
  };
  const battery = `name: ${DOGFOOD_LANE_CHECK}\n`;
  const guardLimb = `github.event.label.name == '${DOGFOOD_LANE_LABEL}')`;
  await mutated('label pin', '⭐ the verdict job\'s second guard limb spelling another label is drift naming that job', `${battery}    needs: [shard]\n    if: >-\n      !cancelled()\n      && contains(github.event.pull_request.labels.*.name, '${DOGFOOD_LANE_LABEL}')\n      && (github.event.action != 'labeled' || ${guardLimb}`, `${battery}    needs: [shard]\n    if: >-\n      !cancelled()\n      && contains(github.event.pull_request.labels.*.name, '${DOGFOOD_LANE_LABEL}')\n      && (github.event.action != 'labeled' || github.event.label.name == 'needs:dogfood')`, "job `battery`'s `if:` names");
  await mutated('label pin', 'a label renamed in every guard is drift naming the shard job too', `labels.*.name, '${DOGFOOD_LANE_LABEL}')`, "labels.*.name, 'needs:dogfood')", "job `shard`'s `if:` names", { all: true });
  await mutated('label pin', 'the concurrency group no longer naming the label is drift', `github.event.label.name != '${DOGFOOD_LANE_LABEL}' && github.run_id`, "github.event.label.name != 'needs:dogfood' && github.run_id", '`concurrency.group` does not name');
  await mutated('check pin', `⭐ the verdict job renamed is drift: 0 jobs carry \`${DOGFOOD_LANE_CHECK}\``, battery, 'name: Dogfood battery verdict (opt-in)\n', `0 job(s) carry \`name: ${DOGFOOD_LANE_CHECK}\``);
  await mutated('check pin', 'a second job taking the check\'s name is drift naming both', /name: Dogfood battery shard \(\$\{\{ matrix\.shard \}\}\/\d+, opt-in\)\n/, battery, '2 job(s) carry');
  t('workflow pin', '⭐ an absent workflow file is drift naming the path', (await dogfoodLaneLiteralDrift(null)).drift.some((d) => d.includes(`\`${DOGFOOD_LANE_WORKFLOW}\` is absent`)));
  t('workflow pin', 'a root with no workflow at the path reads as absent, never as an empty file', readDogfoodLaneWorkflow(join(ROOT, 'scripts')) === null);
  t('workflow pin', 'unparseable YAML and a file with no jobs are drift, never a pass', [(await dogfoodLaneLiteralDrift('jobs: [\n')).drift[0]?.includes('does not parse'), (await dogfoodLaneLiteralDrift('name: x\n')).drift[0]?.includes('declares no `jobs:`')].every(Boolean));

  // ── matrix pin: the lane slices the battery as the queue does ───────────────
  // No shard count is spelled here: N is read from the live ci.yml through scripts/ci-shard-matrix.mjs, and every
  // mutation is built from it, so a resized queue matrix moves this battery with it.
  const queueText = readQueueWorkflow() ?? '';
  const liveMatrix = await dogfoodLaneMatrixDrift(live, readQueueWorkflow());
  t('matrix pin', `⭐ the live lane slices the battery as the queue does: ${liveMatrix.lane} lane shard(s) against ${liveMatrix.queue} queue shard(s), no drift`, liveMatrix.lane !== null && liveMatrix.lane === liveMatrix.queue && liveMatrix.drift.length === 0, JSON.stringify(liveMatrix));
  const N = liveMatrix.queue ?? 0;
  const roster = (n) => Array.from({ length: n }, (_, i) => i + 1);
  const list = (n) => `[${roster(n).join(', ')}]`;
  // The lane with every spelling of its count moved to `n`: the state a resize of the lane alone leaves behind.
  const laneAt = (n) =>
    text
      .replace(`shard: ${list(N)}`, `shard: ${list(n)}`)
      .split(`\${{ matrix.shard }}/${N}`).join(`\${{ matrix.shard }}/${n}`)
      .split(`--total ${N}`).join(`--total ${n}`)
      .split(`-of-${N}`).join(`-of-${n}`)
      .split(`$k/${N}`).join(`$k/${n}`)
      .split(`${N} of ${N} shards`).join(`${n} of ${n} shards`)
      .replace(`for k in ${roster(N).join(' ')}; do`, `for k in ${roster(n).join(' ')}; do`);
  const matrixCase = async (label, laneCopy, queueCopy, want) => {
    if (laneCopy === text && queueCopy === queueText) return t('matrix pin', label, false, 'the mutation changed neither workflow');
    const { drift } = await dogfoodLaneMatrixDrift(laneCopy, queueCopy);
    t('matrix pin', label, want.every((w) => drift.some((d) => d.includes(w))), JSON.stringify(drift));
  };
  const behind = laneAt(N - 1);
  const behindRead = await dogfoodLaneMatrixDrift(behind, queueText);
  t('matrix pin', `⭐ the lane put back one shard behind the queue (${N - 1} against ${N}, the drift this pin was written for), every other spelling moved with it, is drift naming the two matrices — and only that`, behindRead.drift.length === 1 && behindRead.drift[0].includes(`matrix is ${list(N - 1)} (${N - 1} shards) but`), JSON.stringify(behindRead.drift));
  await matrixCase('only the lane\'s matrix put back, every other spelling left: the matrix and each stale spelling are named', text.replace(`shard: ${list(N)}`, `shard: ${list(N - 1)}`), queueText, [`matrix is ${list(N - 1)}`, `slices \`OS_TEST_SHARD\` as k/${N}, but its matrix is ${N - 1}`, `the verdict counts the credentials of shards ${roster(N).join(' ')}`]);
  const queueAhead = queueText.replace(`shard: ${list(N)}`, `shard: ${list(N + 1)}`).replace(`OS_TEST_SHARD="\${{ matrix.shard }}/${N}"`, `OS_TEST_SHARD="\${{ matrix.shard }}/${N + 1}"`);
  await matrixCase('the queue resized and the lane left behind is drift', text, queueAhead, [`matrix is ${list(N + 1)} (${N + 1})`]);
  await matrixCase('the lane\'s slice alone off the matrix is drift naming the slice', text.replace(`OS_TEST_SHARD="\${{ matrix.shard }}/${N}"`, `OS_TEST_SHARD="\${{ matrix.shard }}/${N - 1}"`), queueText, [`slices \`OS_TEST_SHARD\` as k/${N - 1}`]);
  await matrixCase('the credential\'s `--total` alone off the matrix is drift', text.replace(`--total ${N}`, `--total ${N - 1}`), queueText, [`\`--total\`: ${N - 1} shards`]);
  await matrixCase('⭐ the verdict\'s roster alone one shard short is drift: it would pass a battery with a shard it never counted', text.replace(`for k in ${roster(N).join(' ')}; do`, `for k in ${roster(N - 1).join(' ')}; do`), queueText, [`counts the credentials of shards ${roster(N - 1).join(' ')}`]);
  await matrixCase('the queue no longer spelling the slice as `OS_TEST_SHARD` is drift, never a silent pass', text, queueText.replace(`export OS_TEST_SHARD="\${{ matrix.shard }}/${N}"`, `export OS_DOGFOOD_SLICE="\${{ matrix.shard }}/${N}"`), [`job \`${DOGFOOD_QUEUE_SHARD_JOB}\` in \`${CI_WORKFLOW}\` hands no`]);
  t('matrix pin', 'an absent ci.yml or lane workflow is drift naming the file, never a pass', [(await dogfoodLaneMatrixDrift(text, null)).drift.some((d) => d.includes(`\`${CI_WORKFLOW}\` is absent`)), (await dogfoodLaneMatrixDrift(null, queueText)).drift.some((d) => d.includes(`\`${DOGFOOD_LANE_WORKFLOW}\` is absent`))].every(Boolean));

  // The floor: every declared battery ran at least its pinned cases, and no case ran outside the roster.
  const declared = Object.keys(SELF_TEST_BATTERIES);
  const floor = [];
  if (declared.length < SELF_TEST_BATTERY_FLOOR) floor.push(`SELF_TEST_BATTERIES declares ${declared.length} batteries, below the pinned ${SELF_TEST_BATTERY_FLOOR}`);
  for (const name of seen.keys()) if (!declared.includes(name)) floor.push(`battery "${name}" registered cases but is not declared in SELF_TEST_BATTERIES`);
  for (const name of declared) {
    const count = seen.get(name) ?? 0;
    if (count < SELF_TEST_BATTERIES[name]) floor.push(`battery "${name}" registered ${count} case(s), below its pinned ${SELF_TEST_BATTERIES[name]} — cases that used to run no longer do`);
  }
  for (const line of floor) console.error(`✗ self-test floor: ${line}`);
  failed += floor.length;
  if (failed > 0) {
    console.error(`\n✗ land-dogfood-lane self-test: ${failed} failure(s) (cases and floor).`);
    process.exit(1);
  }
  const total = [...seen.values()].reduce((a, b) => a + b, 0);
  console.log(`\n✓ land-dogfood-lane self-test: ${total} cases pass across ${declared.length} batteries.`);
  selfTestReachedVerdict = true;
}

if (isEntrypoint(import.meta.url)) {
  if (process.argv.slice(2).join(' ') !== '--self-test') {
    console.error('usage: node scripts/pm/land-dogfood-lane.mjs --self-test   (the module is otherwise read by label-write.mjs --land)');
    process.exit(2);
  }
  await selfTest();
  if (!selfTestReachedVerdict) {
    console.error('\n✗ land-dogfood-lane self-test: selfTest() returned without reaching its verdict, so no success line was printed — not a pass.');
    process.exit(1);
  }
}
