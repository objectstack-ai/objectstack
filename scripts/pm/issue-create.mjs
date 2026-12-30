#!/usr/bin/env node
// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * issue-create — the one door a NEW card leaves through.
 *
 *   node scripts/pm/issue-create.mjs --repo owner/name --title-file title.txt --body-file body.md [--label L]… [--assignee A]… [--json]
 *   node scripts/pm/issue-create.mjs --title 'A short title' --body-file body.md --dry-run
 *   node scripts/pm/issue-create.mjs --title-file t.txt --body-file analysis.md --tier-evidence=PATH   # a card whose body is an at-tier decision analysis
 *   node scripts/pm/issue-create.mjs --self-test          # offline, a fake platform, no network at all
 *
 * ## Why this file exists
 *
 * Labels had `label-write.mjs`, comments and bodies had `post-stamped.mjs`,
 * closures had `close-cards.mjs` — CREATION had nothing. So a seat creating a
 * batch of cards reached for a bare `curl` loop, and a loop in which each
 * process paced itself and none paced the fleet is exactly the burst that got
 * an account restricted (`write-pace.mjs`'s header carries the reading). This
 * file is the door: one POST, through the throttle's lease and gap, read back,
 * and reported — and a batch of N cards is N calls of it behind one
 * `write-pace.mjs --announce-batch N`, never a loop of anything else.
 *
 * ## Prose comes from FILES, never from argv
 *
 * A title typed into a shell command is interpolated by that shell before this
 * program sees it: a backticked identifier in a card title once posted as the
 * OUTPUT of the command it named. `--body-file` is the only way to give a body.
 * `--title-file` is the way to give a title; `--title` exists for the plain
 * case and is REFUSED when it carries a backtick or a dollar sign, because by
 * then the shell has already had its turn.
 *
 * ## What it refuses, before any request leaves
 *
 *   - an empty title or body; both title sources, or neither;
 *   - a repo not shaped `owner/name` (the default is the board the sweep
 *     tooling resolves, so a card never lands on a repo nobody named);
 *   - a body carrying `{{NOW}}` / `{{WAS:…}}` — those are `post-stamped.mjs`'s
 *     contract for comments and body EDITS; a new card is dated by the platform;
 *   - a body whose first non-empty line is not the seat's signature,
 *     `LANE@ACCOUNT · ACCOUNT · SESSION` (#27113) — read by `signatureRefusal`
 *     (`check-half-states.mjs`, whose banner carries the shape and the ruling),
 *     listed beside the token refusal when both apply. Every card this door
 *     creates is seat-authored: the workflow-generated cards are written by
 *     their workflows, never through here;
 *   - a body that is a DECISION ANALYSIS declaring `Served-tier:
 *     CONTRACT_REVIEW_TIER` with no `--tier-evidence=PATH`, or with one
 *     `verify-review-tier.mjs` refuses — `analysisTierEvidenceRefusal`
 *     (`post-stamped.mjs`), the analysis half of the judge a comment meets,
 *     imported and ⛔ never restated. Only that half: a `## Contract review`
 *     record is a comment, never a card body, so a body QUOTING one is not
 *     judged as a record. The transcript stays local; neither it nor a model identifier
 *     enters the card. A body that is not an analysis, or names another tier,
 *     is untouched. On a host that keeps no session transcript the analysis
 *     may instead carry `TIER_DECLARED_LINE` directly under its `Served-tier:`
 *     line (ruling record 7471244792) and is planned with no evidence; beside
 *     `--tier-evidence`, or on a host that keeps one, that line is refused —
 *     the same judge's verdict, never a second one here.
 *
 * ## The transport — `OS_FLEET_TRANSPORT` direct | dispatch | auto
 *
 * `direct` is the one POST above with the token this process holds.
 * `dispatch` packs that SAME create into ONE `repository_dispatch` and
 * `scripts/pm/fleet-write/dispatch.mjs` waits for the relay run that performs
 * it as `objectstack-fleet[bot]` — a cloud seat container's proxy replaces the
 * Authorization header, so that is the only way it can create as the fleet.
 * `auto` (the default) takes `dispatch` there and `direct` elsewhere, and says
 * which. Under the relay the new card's number is the one the relay run's
 * annotation carries — the platform's own answer to the create, reported on
 * the job's check run because a seat container reads neither the run's log
 * nor its summary (`fleet-write/dispatch.mjs`, "The run's annotations").
 * Only when no annotation names it is the number found by READING the board:
 * the newest issue on the target created at or after the dispatch whose title
 * is the one sent. Either way, then the same read-back as the direct path.
 * ⛔ Once a dispatch is ACCEPTED, or its answer is lost, its run is the only
 * answer: no run in the start window, or none completed, is exit 6 under
 * `auto` exactly as under `dispatch` — never the direct POST after it. The
 * relay may merely be queued, and the POST would create the card as the seat's
 * personal account instead of the fleet's — and a second card if the run then
 * executes (`fleet-write/dispatch.mjs`'s no-run conformance pins every sender
 * to this).
 *
 * ## An `area:*` the North Star does not list is refused
 *
 * On a board `docs/NORTH-STAR.md` governs (`NORTH_STAR_REPOS`), every public
 * card carries exactly one `area:*` label from its *Product areas* table. A
 * `--label` set whose `area:*` labels are not exactly one of that table's is
 * refused as usage (exit 2), dry run included, naming the labels the table
 * lists: a retired or invented area (`area:auth`), or a second area. The
 * table is read, only when an `area:*` label is present, by
 * `first-touch-sweep.mjs`'s own reader (`northStarAreas`,
 * `readNorthStarFile`), imported and ⛔ never copied, so the sweep and this
 * door read one area list. They differ in the exclusions: the sweep's
 * `offListArea` skips a card carrying `tracking`, `status:parked`,
 * `pm:seat`, a run-record label or `security`, and this door asks the rule
 * of every label set, so the door is the stricter of the two. No `area:*`
 * at all passes: triage's first touch sets it. Another board passes
 * untouched — cloud keeps its own areas. A table this checkout cannot read
 * is PREREQUISITE NOT MET (exit 3), never a refusal that passes.
 *
 * ## A retired lane alias is written as its lane
 *
 * A `--label` naming a retired lane spelling (`domain:engine`, `domain:services`,
 * `domain:cli`, `domain:rest`) is sent as `domain:server`, on either transport,
 * and the dry run and the read-back line say so — `rewriteRetiredLaneLabels`
 * (`fleet-write/dispatch.mjs`) over the one alias map. ⛔ A rewrite, never a
 * refusal: no card is held back for its label.
 *
 * ## The kind rule
 *
 * A `--label` the kind rule forbids on an issue (`pm:awaiting-merge`, any case)
 * is refused as usage (exit 2), on a dry run too, with the rule quoted —
 * `refuseKindLabels` (`label-write.mjs`), the one rule every label door asks.
 *
 * ## The filing gate's three refusals
 *
 * Asked of every plan, dry run included, each usage (exit 2) with its
 * prescription: a title naming the per-PR `review follow-ups of PR` list card;
 * a `Source: fleet` card labelled `priority:p3` whose body carries no
 * `If-never-done:` line, answers `nothing` with no kept class beside it, or
 * answers outside the closed vocabulary; a `Filing gate: ③` line quoting no
 * maintainer word inside 「…」.
 * The rules, their reasons and what they leave alone live in
 * `issue-create.filing-gate.mjs` (`filingGateRefusals`), imported and ⛔ never
 * restated here.
 *
 * ## Read-back
 *
 * After a 201 the card is fetched again and its title compared. A mismatch is
 * exit 4 — the one exit that means the board now holds something nobody asked
 * for — and the number is printed either way, so nothing is created twice.
 *
 * ## Exit codes — capture them BEFORE any pipe (label-write's ladder)
 *
 *   0   created, and the read-back matched. The number and URL are printed;
 *       `--json` adds one JSON line on stdout.
 *   2   usage, or a refusal above.
 *   3   PREREQUISITE NOT MET — no token, the platform unreachable, the
 *       credential rate-limit exhausted, or the North Star area table
 *       unreadable while an `area:*` label was given (a refusal of the
 *       caller's own input beside it wins: exit 2). Nothing was created.
 *   4   created, and the READ-BACK DISAGREES. The number is printed.
 *   5   the platform refused (403 / 404 / 422 …). Its own sentence is printed.
 *   6   UNCONFIRMED — the dispatch was accepted, or its answer was lost, and
 *       its run did not appear or did not complete within the ceiling; or the
 *       created card could not be found by title afterwards. The run URL is
 *       printed when there is one. Go READ the board;
 *       ⛔ never re-run blind: a second dispatch is a second card.
 *  10   the write throttle refused (a stop marker, no turn on the lease, the
 *       hourly budget). Nothing was sent.
 */

import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import process from 'node:process';
import { fileURLToPath } from 'node:url';

import { isEntrypoint } from '../invoked-as.mjs';
import { DECISION_FACET_MARKER, EXIT_PREREQUISITE_NOT_MET, PROXY_FLAG, SEAT_SIGNATURE_SHAPE, proxyRearmPlan, resolveSweepRepo, signatureRefusal } from './check-half-states.mjs';
import { analysisTierEvidenceRefusal, recordTierEvidenceRefusalText } from './post-stamped.mjs';
import { TIER_DECLARED_LINE } from './record-recognisers.mjs';
// The self-test's transcript fixtures name the tier by the constants' own values, ⛔ never a spelled model id.
import { CONTRACT_REVIEW_TIER, CONTRACT_REVIEW_TIER_NAME } from './dispatch-gates.mjs';
import { EXIT_UNCONFIRMED, exitForResult, matchRunAnnotations, packRequest, parseRelayAnnotation, relayAnnotationMessage, resolveRoute, retiredLaneRewriteLine, rewriteRetiredLaneLabels, sendFleetWrite, unconfirmedText } from './fleet-write/dispatch.mjs';
import { refusalText as relayRefusalText } from './fleet-write/validate.mjs';
import { KIND_ISSUE, KIND_RULE_AWAITING_MERGE_PR_ONLY, classifyHttp, refuseKindLabels } from './label-write.mjs';
import { NORTH_STAR_AREA_RULE, NORTH_STAR_PATH, NORTH_STAR_REPOS, northStarAreas, readNorthStarFile } from './first-touch-sweep.mjs';
import { IF_NEVER_DONE_FLEET_KEPT, IF_NEVER_DONE_KEPT, IF_NEVER_DONE_VALUES, REVIEW_ITEM_OUTCOMES, filingGateRefusals } from './issue-create.filing-gate.mjs';
import { EXIT_WRITE_PACE_REFUSED, isWriteMethod, noteResponse, paceWrite, releaseWriteLease } from './write-pace.mjs';
import { ledgerDelegated, withWriteLedger } from './round-open.mjs';

const SELF_PATH = fileURLToPath(import.meta.url);
const API = 'https://api.github.com';
const TOKEN = process.env.GITHUB_TOKEN ?? process.env.GH_TOKEN ?? '';
const PROXY_REARM_GUARD = 'OS_ISSUE_CREATE_PROXY_REARMED';

export const EXIT_OK = 0;
export const EXIT_USAGE = 2;
export const EXIT_PREREQUISITE = EXIT_PREREQUISITE_NOT_MET;
export const EXIT_READ_BACK_MISMATCH = 4;
export const EXIT_PLATFORM_REFUSAL = 5;

export const REPO_SHAPE = /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/;
const STAMP_TOKEN = /\{\{(?:NOW|WAS:)/;

// ---------------------------------------------------------------------------
// The pure core — arguments, the plan, the payload, the verdict on a status.
// ---------------------------------------------------------------------------

export function parseArgs(argv) {
  const opts = { repo: null, title: null, titleFile: null, bodyFile: null, tierEvidence: null, labels: [], assignees: [], json: false, dryRun: false, selfTest: false, help: false, unknown: [], errors: [] };
  const args = [...argv];
  const value = (flag) => {
    const v = args.shift();
    if (v === undefined || v.startsWith('--')) {
      opts.errors.push(`${flag} needs a value`);
      return null;
    }
    return v;
  };
  while (args.length) {
    const a = args.shift();
    if (a === '--help' || a === '-h') opts.help = true;
    else if (a === '--self-test') opts.selfTest = true;
    else if (a === '--json') opts.json = true;
    else if (a === '--dry-run') opts.dryRun = true;
    else if (a === '--repo') opts.repo = value(a);
    else if (a === '--title') opts.title = value(a);
    else if (a === '--title-file') opts.titleFile = value(a);
    else if (a === '--body-file') opts.bodyFile = value(a);
    else if (a === '--tier-evidence') opts.tierEvidence = value(a);
    else if (a === '--label') {
      const v = value(a);
      if (v !== null) opts.labels.push(v);
    } else if (a === '--assignee') {
      const v = value(a);
      if (v !== null) opts.assignees.push(v);
    } else if (a.startsWith('--') && a.includes('=')) {
      // `--title=x` is accepted for the flags that take a value, so a caller
      // used to the other tools' spelling is not refused for it.
      const [k, ...rest] = a.split('=');
      args.unshift(k, rest.join('='));
    } else opts.unknown.push(a);
  }
  return opts;
}

/** Order-preserving de-duplication of non-empty strings. */
function dedupe(values) {
  const out = [];
  for (const v of values) {
    const s = String(v ?? '').trim();
    if (s && !out.includes(s)) out.push(s);
  }
  return out;
}

/**
 * The North Star area rule on a new card's labels (header). Answers `null` (nothing to refuse), or
 * `{ prerequisite, why }`: `prerequisite` true when the table could not be read, false when the labels break it.
 * `readNorthStar` is injected so the self-test drives each answer; the table is read only when an `area:*` is given.
 */
export function northStarAreaRefusal({ repo, labels, readNorthStar = readNorthStarFile }) {
  if (!NORTH_STAR_REPOS.includes(String(repo).toLowerCase())) return null;
  const own = (labels ?? []).filter((l) => String(l).toLowerCase().startsWith('area:'));
  if (own.length === 0) return null;
  let text;
  try {
    text = readNorthStar();
  } catch (e) {
    return { prerequisite: true, why: `PREREQUISITE NOT MET — ${NORTH_STAR_PATH} could not be read (${e?.message ?? 'read threw'}), so the area list that --label ${own.join(', ')} must come from is unknown` };
  }
  const parsed = northStarAreas(text);
  if (!parsed.ok) return { prerequisite: true, why: `PREREQUISITE NOT MET — ${parsed.error}, so the area list that --label ${own.join(', ')} must come from is unknown` };
  const lowered = own.map((l) => String(l).toLowerCase());
  if (lowered.length === 1 && parsed.areas.includes(lowered[0])) return null;
  const offList = own.filter((l) => !parsed.areas.includes(String(l).toLowerCase()));
  const what = offList.length ? `--label ${offList.join(', ')} ${offList.length === 1 ? 'is' : 'are'} not a North Star area` : `the card would carry ${own.length} area:* labels (${own.join(', ')})`;
  return {
    prerequisite: false,
    why: `${what} — ${NORTH_STAR_PATH}: 「${NORTH_STAR_AREA_RULE}」, from its table: ${parsed.areas.join(', ')}. Pass exactly one of them, or no area:* and let triage's first touch set it.`,
  };
}

/**
 * The plan: what will be sent, to which board, or why not. `read` is injected
 * so the self-test never touches a real file for its refusals; `readNorthStar` likewise for the area table.
 */
export function planFrom(opts, { read = (p) => readFileSync(p, 'utf8'), env = process.env, readNorthStar = readNorthStarFile } = {}) {
  const errors = [];
  let prerequisite = 0;
  const resolved = opts.repo ? { repo: String(opts.repo).trim(), source: '--repo' } : resolveSweepRepo(env);
  const repo = resolved.repo;
  if (!REPO_SHAPE.test(repo)) errors.push(`the repo must be owner/name; got ${JSON.stringify(repo)} (from ${resolved.source})`);

  let title = null;
  if (opts.title !== null && opts.titleFile !== null) errors.push('give the title ONCE: --title or --title-file, not both');
  else if (opts.title === null && opts.titleFile === null) errors.push('a title is required: --title-file <path> (recommended) or --title <text>');
  else if (opts.titleFile !== null) {
    try {
      title = read(opts.titleFile);
    } catch (e) {
      errors.push(`--title-file ${opts.titleFile} cannot be read (${e?.message ?? 'unreadable'})`);
    }
  } else {
    title = opts.title;
    if (/[`$]/.test(title)) {
      errors.push('--title carries a backtick or a dollar sign — the shell has already had its turn on it; put the title in a file and pass --title-file');
    }
  }
  if (title !== null) {
    title = String(title).replace(/\r?\n/g, ' ').trim();
    if (!title) errors.push('the title is empty');
  }

  let body = null;
  if (opts.bodyFile === null) errors.push('a body is required: --body-file <path> — a body never comes from argv');
  else {
    try {
      body = read(opts.bodyFile);
    } catch (e) {
      errors.push(`--body-file ${opts.bodyFile} cannot be read (${e?.message ?? 'unreadable'})`);
    }
  }
  if (body !== null) {
    body = String(body).replace(/\r\n/g, '\n').trim();
    if (!body) errors.push('the body is empty — a card names its evidence');
    else {
      if (STAMP_TOKEN.test(body)) errors.push('the body carries a {{NOW}} / {{WAS:…}} token — those are post-stamped.mjs\'s contract for comments; a new card is dated by the platform');
      // The signature (#27113), judged beside the token rule so a body breaking both hears both.
      const unsigned = signatureRefusal(body);
      if (unsigned !== null) errors.push(`the body carries no signature line — ${unsigned.why}; its first line reads \`${unsigned.line}\`. Write ${SEAT_SIGNATURE_SHAPE} as the FIRST line; nothing inserts it for you`);
      // A decision analysis at the contract-review tier carries local evidence that passes — post-stamped's own judge (header).
      if (opts.tierEvidence === '') errors.push('--tier-evidence= names no file. Pass the analysing run\'s transcript (a sub-agent\'s output file, or this session\'s own): --tier-evidence=PATH');
      else {
        // The ANALYSIS half only: a record is a comment, never a card body, so a body quoting one is not judged as one.
        const tier = analysisTierEvidenceRefusal(body, opts.tierEvidence ?? null);
        if (tier !== null) errors.push(recordTierEvidenceRefusalText(tier, { tool: 'issue-create' }));
      }
    }
  }

  // A retired lane alias is written as its lane (header): a rewrite, never a refusal.
  const lanes = rewriteRetiredLaneLabels(dedupe(opts.labels));
  const labels = lanes.labels;
  // The kind rule (label-write.mjs), asked of a new card's labels before any write, dry run included.
  const wrongKind = refuseKindLabels({ kind: KIND_ISSUE, add: labels, ref: 'the new card' });
  if (wrongKind) errors.push(wrongKind);
  // The North Star area rule (header), asked of the labels as they will be sent, dry run included.
  const area = northStarAreaRefusal({ repo, labels, readNorthStar });
  if (area) {
    errors.push(area.why);
    if (area.prerequisite) prerequisite += 1;
  }
  // The filing gate's three refusals (header), asked of the card as it will be sent, dry run included.
  errors.push(...filingGateRefusals({ title, body, labels }));
  const assignees = dedupe(opts.assignees);
  const payload = { title: title ?? '', body: body ?? '' };
  if (labels.length) payload.labels = labels;
  if (assignees.length) payload.assignees = assignees;
  return { ok: errors.length === 0, errors, prerequisite, repo, payload, laneRewrites: lanes.rewrites };
}

/** The exit a refused plan takes: only an unreadable area table, with no refusal of the caller's own input beside it, is the environment's (3). */
export const planRefusalExit = (plan) => (plan.prerequisite > 0 && plan.prerequisite === plan.errors.length ? EXIT_PREREQUISITE : EXIT_USAGE);

/** What `--dry-run` prints: the whole request, nothing sent. */
export function dryRunText(plan) {
  return [
    `issue-create --dry-run — NOTHING was sent.`,
    `  POST /repos/${plan.repo}/issues`,
    `  title     : ${plan.payload.title}`,
    `  labels    : ${plan.payload.labels?.join(', ') ?? '(none)'}`,
    ...(plan.laneRewrites ?? []).map((r) => `  rewritten : ${retiredLaneRewriteLine(r)}`),
    `  assignees : ${plan.payload.assignees?.join(', ') ?? '(none)'}`,
    `  body      : ${plan.payload.body.length} chars, ${plan.payload.body.split('\n').length} line(s)`,
  ].join('\n');
}

/** The exit a transport verdict maps to. `null` means "carry on". */
export function exitForVerdict(verdict) {
  if (verdict === 'ok') return null;
  if (verdict === 'prerequisite' || verdict === 'ratelimit') return EXIT_PREREQUISITE;
  return EXIT_PLATFORM_REFUSAL;
}

// ---------------------------------------------------------------------------
// Transport — the one shape, with both halves of the throttle around the one
// write verb. ⛔ Nothing here throws on an HTTP status.
// ---------------------------------------------------------------------------

async function rest(path, { method = 'GET', body = null } = {}, deps = {}) {
  const fetchImpl = deps.fetch ?? globalThis.fetch;
  const token = deps.token ?? TOKEN;
  const paceDeps = deps.pace ?? {};
  // ⏱ The throttle, on the write verb only — the POST that creates the card.
  const paced = isWriteMethod(method);
  if (paced) await paceWrite({ token, kind: `issue-create ${method}` }, paceDeps);
  let res;
  try {
    res = await fetchImpl(`${API}${path}`, {
      method,
      headers: {
        accept: 'application/vnd.github+json',
        'x-github-api-version': '2022-11-28',
        ...(token ? { authorization: `Bearer ${token}` } : {}),
        ...(body ? { 'content-type': 'application/json' } : {}),
      },
      ...(body ? { body: JSON.stringify(body) } : {}),
    });
  } catch (e) {
    if (paced) releaseWriteLease(paceDeps.file); // ⏱ rule ④: no response will come, so the fleet's turn ends here
    return { status: 0, rateRemaining: null, json: null, detail: e?.message ?? 'fetch threw', call: `${method} ${path}` };
  }
  const rateRemaining = res.headers.get('x-ratelimit-remaining');
  let json = null;
  if (res.status !== 204) {
    try {
      json = await res.json();
    } catch {
      json = null;
    }
  }
  // ⏱ …and the other half, with the verdict `classifyHttp` already reached.
  if (paced) {
    noteResponse(
      {
        token,
        status: res.status,
        headers: res.headers,
        body: json,
        verdict: classifyHttp({ status: res.status, rateRemaining: rateRemaining === null ? null : Number(rateRemaining) }),
      },
      paceDeps,
    );
  }
  return {
    status: res.status,
    rateRemaining: rateRemaining === null ? null : Number(rateRemaining),
    json,
    detail: typeof json?.message === 'string' ? json.message : '',
    call: `${method} ${path}`,
  };
}

/**
 * Create the card the plan describes, read it back, and say what happened.
 * Returns `{ exitCode, number, url, author, lines }`; never throws on a status.
 */
export async function createIssue(plan, deps = {}) {
  const lines = [];
  const token = deps.token ?? TOKEN;
  if (!token) {
    lines.push('✗ issue-create: no GITHUB_TOKEN / GH_TOKEN in the environment — nothing was sent. Run it through scripts/pm/with-fleet.sh, which mints the fleet identity.');
    return { exitCode: EXIT_PREREQUISITE, number: null, url: null, author: null, lines };
  }
  const route = deps.route ?? (await resolveRoute(deps.env ?? process.env));
  if (route.error) {
    lines.push(`✗ issue-create: PREREQUISITE NOT MET — ${route.error} Nothing was sent.`);
    return { exitCode: EXIT_PREREQUISITE, number: null, url: null, author: null, lines, transport: route.transport };
  }
  lines.push(`  issue-create: transport ${route.transport} — ${route.reason}`);

  let number = null;
  let url = null;
  let author = null;
  let relay = null;
  if (route.transport === 'dispatch') {
    const packed = packRequest({ repo: plan.repo, session: route.session, actions: [{ op: 'issue_create', ...plan.payload }] });
    if (!packed.ok) {
      lines.push(relayRefusalText(packed.errors), '  Nothing was sent.');
      return { exitCode: EXIT_USAGE, number: null, url: null, author: null, lines, transport: route.transport };
    }
    const dispatchedAt = (deps.now ?? (() => Date.now()))();
    const sent = await (deps.send ?? sendFleetWrite)(packed.payload, { token, log: (line) => lines.push(`  ${line}`) });
    if (sent.ok) {
      relay = sent;
      // The number the relay run's annotation carries — the platform's own answer to the create, matched by
      // `sendFleetWrite` to this stroke's one action and to this repository — is read first (header).
      const named = (sent.annotations?.rows ?? []).find((a) => a.op === 'issue_create' && a.action === 1) ?? null;
      if (named) {
        number = named.number;
        url = named.url;
        lines.push(`✓ issue-create: created #${number} ${url} — via the relay run ${sent.run?.url ?? sent.run?.id ?? ''}, the number from the run's annotation`);
      } else {
        // No annotation names it, so the board does: the newest issue on the target created at or after the
        // dispatch carrying the title sent is the one — and the ordinary read-back below then judges it.
        const since = new Date(dispatchedAt - 60_000).toISOString();
        const listed = await rest(`/repos/${plan.repo}/issues?state=all&sort=created&direction=desc&per_page=30&since=${encodeURIComponent(since)}`, {}, deps);
        const hit = (Array.isArray(listed.json) ? listed.json : []).find((i) => !i.pull_request && String(i.title ?? '').trim() === plan.payload.title && Date.parse(i.created_at) >= dispatchedAt - 60_000);
        if (listed.status !== 200 || !hit) {
          lines.push(
            `✗ issue-create: UNCONFIRMED — the relay run ${sent.run?.url ?? sent.run?.id ?? ''} completed, but ${listed.status !== 200 ? `${listed.call} → HTTP ${listed.status}` : 'no issue created since the dispatch carries the title sent'}. ` +
              `Go READ the board; ⛔ do not re-run blind — a second dispatch is a second card. Exit ${EXIT_UNCONFIRMED}.`,
          );
          return { exitCode: EXIT_UNCONFIRMED, number: null, url: null, author: null, lines, transport: route.transport, relay };
        }
        number = hit.number;
        url = hit.html_url ?? null;
        author = hit.user?.login ?? null;
        lines.push(`✓ issue-create: created #${number}${url ? ` ${url}` : ''}${author ? ` (as ${author})` : ''} — via the relay run ${sent.run?.url ?? sent.run?.id ?? ''}`);
      }
    } else if (sent.state === 'no-run' || sent.state === 'timeout') {
      // ⛔ Under EVERY transport request, `auto` included: the dispatch was accepted, or its answer was lost, and it may
      // still run, so the direct POST here would be a card created as the seat's personal account — and a second card
      // when the run executes.
      lines.push(unconfirmedText(sent, 'issue-create'));
      return { exitCode: EXIT_UNCONFIRMED, number: null, url: null, author: null, lines, transport: route.transport, relay: sent };
    } else {
      lines.push(`✗ issue-create: relay ${sent.state === 'refused' ? 'REFUSED the dispatch' : 'run FAILED'} — ${sent.detail}${sent.run?.url ? ` ${sent.run.url}` : ''}. ⛔ Not retried and not fallen back: go READ the run and the board.`);
      return { exitCode: exitForResult(sent), number: null, url: null, author: null, lines, transport: route.transport, relay: sent };
    }
  }

  if (relay === null) {
    const created = await rest(`/repos/${plan.repo}/issues`, { method: 'POST', body: plan.payload }, deps);
    const verdict = classifyHttp({ status: created.status, rateRemaining: created.rateRemaining });
    const bad = exitForVerdict(verdict);
    if (bad !== null || !Number.isInteger(created.json?.number)) {
      lines.push(`✗ issue-create: ${created.call} → HTTP ${created.status}${created.detail ? ` — ${created.detail}` : ''} (${verdict}). Nothing was created.`);
      if (verdict === 'ratelimit') lines.push('  The credential is rate-limit exhausted: this binds the IDENTITY, so switching tools or tokens to keep writing is the same act as retrying. ⛔ Do not.');
      return { exitCode: bad ?? EXIT_PLATFORM_REFUSAL, number: null, url: null, author: null, lines, transport: route.transport };
    }
    number = created.json.number;
    url = created.json.html_url ?? null;
    author = created.json.user?.login ?? null;
    lines.push(`✓ issue-create: created #${number}${url ? ` ${url}` : ''}${author ? ` (as ${author})` : ''}`);
  }

  const back = await rest(`/repos/${plan.repo}/issues/${number}`, {}, deps);
  if (back.status !== 200 || !back.json) {
    lines.push(`✗ issue-create: the read-back ${back.call} → HTTP ${back.status}${back.detail ? ` — ${back.detail}` : ''}; #${number} exists but could not be verified.`);
    return { exitCode: EXIT_READ_BACK_MISMATCH, number, url, author, lines };
  }
  // The author the card answers with, when nothing named it before (a number from the relay run's annotation).
  author = author ?? back.json.user?.login ?? null;
  const gotTitle = String(back.json.title ?? '').trim();
  if (gotTitle !== plan.payload.title) {
    lines.push(`✗ issue-create: read-back of #${number} disagrees — title ${JSON.stringify(gotTitle)}, wanted ${JSON.stringify(plan.payload.title)}.`);
    return { exitCode: EXIT_READ_BACK_MISMATCH, number, url, author, lines };
  }
  const rewritten = (plan.laneRewrites ?? []).map(retiredLaneRewriteLine);
  lines.push(`  read-back: #${number} title matches; state ${back.json.state ?? '?'}; labels ${(back.json.labels ?? []).map((l) => l?.name ?? l).join(', ') || '(none)'}${rewritten.length ? ` (${rewritten.join('; ')})` : ''}.`);
  return { exitCode: EXIT_OK, number, url, author, lines, transport: route.transport, relay };
}

/**
 * The no-run conformance probe — `fleet-write/dispatch.mjs`'s header names the
 * contract and its self-test drives it: ONE create through `createIssue`, the
 * real write path, against an offline fake platform, on the route, the sender
 * and the throttle the conformance hands in. Answers the exit, every request
 * that left this process directly (`METHOD /path`), and what the tool printed.
 */
export async function relayMissProbe({ route, send, pace }) {
  const repo = 'objectstack-ai/objectstack';
  const files = { 'probe-title.txt': 'relay-miss probe', 'probe-body.md': 'A probe card, never sent anywhere real.' };
  const plan = planFrom(parseArgs(['--repo', repo, '--title-file', 'probe-title.txt', '--body-file', 'probe-body.md']), { read: (p) => files[p], env: {} });
  const answers = {
    [`POST /repos/${repo}/issues`]: { status: 201, json: { number: 12, html_url: `https://github.test/${repo}/issues/12`, user: { login: 'probe' } } },
    [`GET /repos/${repo}/issues/12`]: { status: 200, json: { number: 12, title: plan.payload.title, state: 'open', labels: [] } },
  };
  const calls = [];
  const fetch = async (url, init = {}) => {
    const call = `${init.method ?? 'GET'} ${new URL(url).pathname}`;
    calls.push(call);
    const a = answers[call] ?? { status: 404, json: { message: 'Not Found' } };
    return { status: a.status, headers: new Headers({ 'x-ratelimit-remaining': '4999' }), json: async () => a.json };
  };
  const r = await createIssue(plan, { fetch, token: 'probe-token', pace, route, send });
  return { exit: r.exitCode, calls, text: r.lines.join('\n') };
}

// ---------------------------------------------------------------------------
// Self-test — offline: a fake platform, injected file reads, no network.
// ---------------------------------------------------------------------------

const FILING_GATE_BATTERY = 'the filing gate: a per-PR review follow-up list title, a fleet p3 card answering no If-never-done (or nothing, or outside the vocabulary) and a gate ③ line quoting no maintainer word are refused before any request, each with its prescription; every real value, another source, another grade and a quoted ③ line plan';
const LEDGER_BATTERY = "the round's write ledger: with PM_WRITE_LEDGER set, ONE line per invocation through round-open.mjs's writer";
const SELF_TEST_BATTERIES = Object.freeze({
  'the arguments: files not argv for prose, exactly one title source, a repo shape': 10,
  'the payload: title trimmed to one line, labels and assignees de-duplicated, nothing invented': 5,
  "the signature: a card body opens with the seat's signature line, or the plan is refused before any request": 10,
  'the transport: a fake platform, and what each answer does to the exit code': 9,
  'dry-run: no request leaves, and the plan is printed': 4,
  'the wiring: both halves around the one POST, on the write verb only': 4,
  'the relay transport: ONE dispatch carrying the create, the card found by title since the dispatch, and an accepted dispatch with no run UNCONFIRMED under auto too — never the direct POST': 9,
  'the retired lane aliases: a domain:engine / services / cli / rest --label is sent as domain:server on either transport, the dry run and the read-back say so, a live domain:* label passes untouched, and nothing is refused': 8,
  "the relay annotation: the number the relay run's annotation carries is read first — the card read back at it with NO list; absent, the title finds it as before; the read-back still judges the annotated card": 5,
  'the analysis tier: a card body that is a decision analysis declaring CONTRACT_REVIEW_TIER is planned only on a transcript verify-review-tier.mjs passes, or on the declared line where the host keeps none — post-stamped\'s own judge; another tier, a body that is no analysis and a body quoting a record are untouched':12,
  "the North Star areas: on a board it governs, an area:* its table does not list, or a second one, is refused before any request by first-touch-sweep's own reader; one listed area, no area and another board pass, and an unreadable table is a prerequisite": 13,
  [FILING_GATE_BATTERY]: 24,
  [LEDGER_BATTERY]: 3,
});
const SELF_TEST_BATTERY_FLOOR = 12;
const UNATTRIBUTED_BATTERY = '(unattributed)';

const batteryCases = new Map();
let openBattery = null;
const battery = (name) => {
  openBattery = name;
};

let selfTestReachedVerdict = false;

export async function selfTest() {
  const cases = [];
  const t = (name, actual, expected = true, detail) => {
    const bucket = openBattery ?? UNATTRIBUTED_BATTERY;
    batteryCases.set(bucket, (batteryCases.get(bucket) ?? 0) + 1);
    const ok = JSON.stringify(actual) === JSON.stringify(expected);
    cases.push({ name, ok, detail: ok ? '' : `${detail ? `${detail} — ` : ''}got ${JSON.stringify(actual)}, want ${JSON.stringify(expected)}` });
  };
  const { mkdtempSync, rmSync, writeFileSync, readFileSync: readReal, existsSync } = await import('node:fs');
  const { tmpdir } = await import('node:os');
  const { join } = await import('node:path');

  // Every body a seat hands this door opens with the seat's signature (#27113), so the fixtures that must plan do too.
  const SIG = 'domain:skills#2 · os-justin · session_01ABCDEFGHJKMNPQRSTVWXYZ';
  const files = {
    'title.txt': '  A card with `backticks` and $HOME in it \n',
    'body.md': `${SIG}\nEvidence: a repro.\n\n- step one\n`,
    'empty.md': '   \n',
    'stamped.md': `${SIG}\nReading time {{NOW}}\n`,
    'unsigned.md': 'Evidence: a repro.\n\n- step one\n',
    'unsigned-stamped.md': 'Reading time {{NOW}}\n',
    'near-miss.md': 'domain:skills#2 - os-justin - session_01ABCDEFGHJKMNPQRSTVWXYZ\nEvidence.\n',
    // The second seat mark (ruling record 7249169754): a seat named by its account, and that seat under another account.
    'account-seat.md': 'repo:objectstack@os-justin · os-justin · session_01ABCDEFGHJKMNPQRSTVWXYZ\nEvidence: a repro.\n',
    'account-seat-other.md': 'repo:objectstack@os-justin · os-elon · session_01ABCDEFGHJKMNPQRSTVWXYZ\nEvidence.\n',
    'second-line.md': 'Evidence: a repro.\n\ndomain:skills#2 · os-justin · session_01ABCDEFGHJKMNPQRSTVWXYZ\n',
  };
  const read = (p) => {
    if (!(p in files)) throw new Error('ENOENT');
    return files[p];
  };
  const env = { PM_SWEEP_REPO: 'objectstack-ai/objectstack' };

  // ── the arguments ─────────────────────────────────────────────────────────
  battery('the arguments: files not argv for prose, exactly one title source, a repo shape');
  {
    const good = planFrom(parseArgs(['--title-file', 'title.txt', '--body-file', 'body.md']), { read, env });
    t('a title file and a body file make a plan', good.ok, true, good.errors.join(' | '));
    t('…on the board the environment resolves when --repo is absent', good.repo, 'objectstack-ai/objectstack');
    t('--repo overrides it', planFrom(parseArgs(['--repo', 'o/r', '--title', 'x', '--body-file', 'body.md']), { read, env }).repo, 'o/r');
    t('a repo that is not owner/name is refused', planFrom(parseArgs(['--repo', 'nope', '--title', 'x', '--body-file', 'body.md']), { read, env }).errors.some((e) => e.includes('owner/name')));
    t('both title sources are refused', planFrom(parseArgs(['--title', 'x', '--title-file', 'title.txt', '--body-file', 'body.md']), { read, env }).errors.some((e) => e.includes('ONCE')));
    t('neither is refused', planFrom(parseArgs(['--body-file', 'body.md']), { read, env }).errors.some((e) => e.includes('a title is required')));
    t('⛔ a --title carrying a backtick or a dollar sign is refused — the shell already had its turn', planFrom(parseArgs(['--title', 'the `id` field', '--body-file', 'body.md']), { read, env }).errors.some((e) => e.includes('backtick')));
    t('…while the same title from a FILE is accepted verbatim', good.payload.title, 'A card with `backticks` and $HOME in it');
    t('a body never comes from argv: --body-file is required', planFrom(parseArgs(['--title', 'x']), { read, env }).errors.some((e) => e.includes('--body-file')));
    t('an unreadable file is a refusal, not a crash', planFrom(parseArgs(['--title', 'x', '--body-file', 'missing.md']), { read, env }).errors.some((e) => e.includes('cannot be read')));
    t('a flag without its value is a usage error', parseArgs(['--title']).errors, ['--title needs a value']);
    t('an unknown flag is reported, ⛔ never silently dropped', parseArgs(['--tilte', 'x']).unknown, ['--tilte', 'x']);
  }

  // ── the payload ───────────────────────────────────────────────────────────
  battery('the payload: title trimmed to one line, labels and assignees de-duplicated, nothing invented');
  {
    const p = planFrom(parseArgs(['--title', 'x', '--body-file', 'body.md', '--label', 'a', '--label', 'b', '--label', 'a', '--assignee', 'u', '--assignee', ' u ']), { read, env });
    t('labels are de-duplicated in order', p.payload.labels, ['a', 'b']);
    t('assignees too, trimmed', p.payload.assignees, ['u']);
    t('no labels ⇒ no labels key at all, nothing invented', 'labels' in planFrom(parseArgs(['--title', 'x', '--body-file', 'body.md']), { read, env }).payload, false);
    t('an empty body is refused', planFrom(parseArgs(['--title', 'x', '--body-file', 'empty.md']), { read, env }).errors.some((e) => e.includes('body is empty')));
    t('a body carrying a stamp token is refused — that is post-stamped\'s contract', planFrom(parseArgs(['--title', 'x', '--body-file', 'stamped.md']), { read, env }).errors.some((e) => e.includes('{{NOW}}')));
  }

  // ── the North Star areas ──────────────────────────────────────────────────
  battery("the North Star areas: on a board it governs, an area:* its table does not list, or a second one, is refused before any request by first-touch-sweep's own reader; one listed area, no area and another board pass, and an unreadable table is a prerequisite");
  {
    const TABLE = ['| Area | What it covers |', '|:--|:--|', '| `area:ai` AI | x |', '| Security (no label) | x |', '| `area:fleet` Fleet | x |', '| `area:cloud` Cloud | x |', '', 'prose'].join('\n');
    const reads = [];
    const star = (text = TABLE) => () => {
      reads.push(1);
      return text;
    };
    const OS = 'objectstack-ai/objectstack';
    const areaPlan = (labels, { repo = OS, readNorthStar = star() } = {}) => planFrom(parseArgs(['--repo', repo, '--title', 'x', '--body-file', 'body.md', ...labels.flatMap((l) => ['--label', l])]), { read, env, readNorthStar });
    t('⭐ one listed area plans, sent as given', [areaPlan(['area:fleet', 'pm:queue']).ok, areaPlan(['area:fleet', 'pm:queue']).payload.labels], [true, ['area:fleet', 'pm:queue']]);
    const off = areaPlan(['area:auth', 'pm:queue']);
    t('⛔ an area the table does not list is refused — usage, not a prerequisite', [off.ok, off.prerequisite], [false, 0]);
    t('…the refusal names the label, quotes the North Star rule and lists the table\'s areas, Security\'s unlabelled row skipped', off.errors.some((e) => e.startsWith('--label area:auth is not a North Star area') && e.includes(NORTH_STAR_AREA_RULE) && e.includes('area:ai, area:fleet, area:cloud.')), true, off.errors.join(' | '));
    const two = areaPlan(['area:fleet', 'area:cloud']);
    t('⛔ two listed areas are refused: exactly one, never two', [two.ok, two.errors.some((e) => e.startsWith('the card would carry 2 area:* labels (area:fleet, area:cloud)'))], [false, true], two.errors.join(' | '));
    t('⛔ a listed area beside an unlisted one names only the unlisted', areaPlan(['area:fleet', 'area:ops']).errors.some((e) => e.startsWith('--label area:ops is not')), true);
    t('labels compare case-insensitively, as GitHub matches them', areaPlan(['AREA:Fleet']).ok, true);
    reads.length = 0;
    const throwing = () => {
      throw new Error('ENOENT');
    };
    t('⭐ no area:* plans — triage\'s first touch sets it — and the table is NOT read', [areaPlan(['pm:queue'], { readNorthStar: throwing }).ok, areaPlan(['pm:queue']).ok, reads.length], [true, true, 0]);
    t('⭐ another board passes untouched: its areas are not this table\'s', [areaPlan(['area:auth'], { repo: 'objectstack-ai/cloud', readNorthStar: throwing }).ok, reads.length], [true, 0]);
    const unread = areaPlan(['area:fleet'], { readNorthStar: throwing });
    const blank = areaPlan(['area:fleet'], { readNorthStar: star('no table here') });
    t('⛔ an unreadable table, or one naming no area, with an area:* given is a PREREQUISITE refusal — never a pass', [unread.ok, unread.prerequisite, unread.errors[0]?.startsWith('PREREQUISITE NOT MET'), blank.ok, blank.prerequisite], [false, 1, true, false, 1]);
    const unreadUnsigned = planFrom(parseArgs(['--repo', OS, '--title', 'x', '--body-file', 'unsigned.md', '--label', 'area:fleet']), { read, env, readNorthStar: throwing });
    t('…which exits 3 alone, and 2 beside a refusal of the caller\'s own input; an off-list area is 2', [planRefusalExit(unread), planRefusalExit(unreadUnsigned), planRefusalExit(off)], [EXIT_PREREQUISITE, EXIT_USAGE, EXIT_USAGE]);
    t('the checkout\'s own docs/NORTH-STAR.md, through the default reader: area:fleet plans, area:auth does not', [planFrom(parseArgs(['--repo', OS, '--title', 'x', '--body-file', 'body.md', '--label', 'area:fleet']), { read, env }).ok, planFrom(parseArgs(['--repo', OS, '--title', 'x', '--body-file', 'body.md', '--label', 'area:auth']), { read, env }).ok], [true, false]);
    const own = readReal(SELF_PATH, 'utf8');
    t('structural: the reader is first-touch-sweep.mjs\'s, imported — ⛔ never a second table parser here', /import \{[^}]*\bnorthStarAreas\b[^}]*\} from '\.\/first-touch-sweep\.mjs';/u.test(own) && !/function\s+(northStarAreas|readNorthStarFile)\b/u.test(own));
    const areaDir = mkdtempSync(join(tmpdir(), 'issue-create-area-'));
    try {
      writeFileSync(join(areaDir, 'b.md'), `${SIG}\nA body.\n`, 'utf8');
      const cli = spawnSync(process.execPath, [SELF_PATH, '--dry-run', '--repo', OS, '--title', 'Dry', '--body-file', join(areaDir, 'b.md'), '--label', 'area:auth'], {
        encoding: 'utf8',
        env: { ...process.env, OS_PM_WRITE_PACE_FILE: join(areaDir, 'pace.jsonl'), GITHUB_TOKEN: 'ghs_FixtureTokenNotRealAtAll0000000000000', GH_TOKEN: '', HTTPS_PROXY: '', https_proxy: '' },
      });
      t('⛔ the CLI refuses area:auth on a DRY RUN too — usage, named on stderr, nothing printed as sent, nothing paced', [cli.status, cli.stderr.includes('--label area:auth is not a North Star area'), cli.stdout.includes('NOTHING was sent'), existsSync(join(areaDir, 'pace.jsonl'))], [EXIT_USAGE, true, false, false], cli.stderr.slice(-300));
    } finally {
      rmSync(areaDir, { recursive: true, force: true });
    }
  }

  // ── the filing gate ───────────────────────────────────────────────────────
  battery(FILING_GATE_BATTERY);
  {
    const gateFiles = { 'list-title.txt': '  Review  Follow-Ups of PR 12\n' };
    const gateRead = (p) => {
      if (p in gateFiles) return gateFiles[p];
      throw new Error('ENOENT');
    };
    let gateBodies = 0;
    const gatePlan = ({ title = 'x', titleFile = null, lines = [], labels = [] } = {}) => {
      const file = `gate-${gateBodies++}.md`;
      gateFiles[file] = [SIG, '', ...lines, '', 'Evidence: a repro.'].join('\n');
      return planFrom(parseArgs([...(titleFile ? ['--title-file', titleFile] : ['--title', title]), '--body-file', file, ...labels.flatMap((l) => ['--label', l])]), { read: gateRead, env });
    };
    const said = (plan, ...parts) => plan.errors.some((e) => parts.every((part) => e.includes(part)));
    const P3 = ['priority:p3', 'pm:queue'];
    const FLEET = 'Filing gate: ① · Source: fleet';

    // (a) the per-PR list card, by its title
    const list = gatePlan({ title: 'review follow-ups of PR #12' });
    t('⛔ (a) a title naming the per-PR review follow-up list card is refused — usage, before any request', [list.ok, list.errors.length, planRefusalExit(list)], [false, 1, EXIT_USAGE], list.errors.join(' | '));
    t('…and the prescription says the card is no longer filed and names all four outcomes, numbered', said(list, 'no longer filed', ...REVIEW_ITEM_OUTCOMES.map((o, i) => `(${i + 1}) ${o}`)), true, list.errors.join(' | '));
    t('⛔ (a) case, spacing, an unhyphenated or spaced spelling and a title FILE are no escape', [gatePlan({ titleFile: 'list-title.txt' }).ok, gatePlan({ title: 'area:data: Review followups of PR 7 (L2)' }).ok, gatePlan({ title: 'review follow ups of PR 7' }).ok], [false, false, false]);
    t('⭐ (a) control: a title naming ONE follow-up of a PR is a single finding and plans', [gatePlan({ title: 'client: add the SDK twin (follow-up of PR 12)' }).ok, gatePlan({ title: 'review follow-up of PR 12: the stale gloss' }).ok], [true, true]);

    // (b) a fleet p3 card answers If-never-done
    const silent = gatePlan({ lines: [FLEET], labels: P3 });
    t('⛔ (b) a `Source: fleet` card at priority:p3 with no `If-never-done:` line is refused — usage', [silent.ok, silent.errors.length, planRefusalExit(silent)], [false, 1, EXIT_USAGE], silent.errors.join(' | '));
    t('…the prescription names the line to write, every value a filed card may answer and the three outcomes that are not a card', said(silent, 'carries no `If-never-done:` line', 'If-never-done: VALUE', IF_NEVER_DONE_VALUES.filter((v) => v !== 'nothing').join(' · '), 'is not filed', 'the PR that found it', '`## Acceptance notes`', 'standing sweep card'), true, silent.errors.join(' | '));
    const nothing = gatePlan({ lines: [FLEET, 'If-never-done: nothing'], labels: P3 });
    t('⛔ (b) …answering `nothing` is refused: a card nobody would miss is not filed, and the three other outcomes are named', [nothing.ok, said(nothing, 'answers `If-never-done: nothing`', 'is not filed', 'the PR that found it', '`## Acceptance notes`', 'standing sweep card')], [false, true], nothing.errors.join(' | '));
    // A `nothing` the first-touch order keeps: it names a kept class on the same line, and plans.
    const keptLine = (cls) => `If-never-done: nothing — kept: ${cls} — the ground and its evidence`;
    const FLEET_AREA = [...P3, 'area:fleet'];
    t('⭐ (b) a `nothing` naming a kept class plans: every class on an `area:fleet` card, and every class but the fleet one on a card of no fleet area', [IF_NEVER_DONE_KEPT.map((c) => gatePlan({ lines: [FLEET, keptLine(c)], labels: FLEET_AREA }).ok), IF_NEVER_DONE_KEPT.map((c) => gatePlan({ lines: [FLEET, keptLine(c)], labels: P3 }).ok)], [IF_NEVER_DONE_KEPT.map(() => true), IF_NEVER_DONE_KEPT.map((c) => c !== IF_NEVER_DONE_FLEET_KEPT)]);
    const offArea = gatePlan({ lines: [FLEET, keptLine(IF_NEVER_DONE_FLEET_KEPT)], labels: P3 });
    t('⛔ (b) …the fleet class off the fleet area is refused, saying so; a `kept:` naming no class of the list, a word that only STARTS like one, a class on ANOTHER line and a class beside an off-vocabulary answer are no keep', [said(offArea, 'answers `If-never-done: nothing`', 'holds only on an `area:fleet` card'), gatePlan({ lines: [FLEET, 'If-never-done: nothing — kept: the filer wants it'], labels: FLEET_AREA }).ok, gatePlan({ lines: [FLEET, `If-never-done: nothing — kept: ${IF_NEVER_DONE_KEPT[0]}s`], labels: FLEET_AREA }).ok, gatePlan({ lines: [FLEET, 'If-never-done: nothing', `kept: ${IF_NEVER_DONE_KEPT[0]}`], labels: FLEET_AREA }).ok, gatePlan({ lines: [FLEET, `If-never-done: tidy — kept: ${IF_NEVER_DONE_KEPT[0]}`], labels: FLEET_AREA }).ok], [true, false, false, false, false], offArea.errors.join(' | '));
    t('…and the refused `nothing` is told the line a kept card writes, with every class of the list', said(nothing, '`If-never-done: nothing — kept: CLASS — evidence`', IF_NEVER_DONE_KEPT.join(' · ')), true, nothing.errors.join(' | '));
    const offVocabulary = ['If-never-done: tidy', 'If-never-done:', 'If-never-done: blocks the next PR', 'If-never-done: blocks #N', 'If-never-done: evaluation', 'If-never-done: nothingness'].map((line) => gatePlan({ lines: [FLEET, line], labels: P3 }));
    t('⛔ (b) …a value outside the closed vocabulary, an empty one, a `blocks` naming no card and a word that merely STARTS like a value are refused, the line read back', [offVocabulary.map((p) => p.ok), said(offVocabulary[0], 'no value of the closed vocabulary', '`tidy`')], [[false, false, false, false, false, false], true], offVocabulary[0].errors.join(' | '));
    const real = ['customer-visible — the list page shows a stale count', 'wrong-data', 'security', 'eval', 'shipped-text', 'blocks #12', 'blocks owner/name#12 — the release card'];
    t('⭐ (b) every other value of the vocabulary plans, `blocks` with a card on this board or another', real.map((v) => gatePlan({ lines: [FLEET, `If-never-done: ${v}`], labels: P3 }).ok), real.map(() => true));
    t('…and the vocabulary is the closed list the rule names, `nothing` last', IF_NEVER_DONE_VALUES, ['customer-visible', 'wrong-data', 'security', 'eval', 'shipped-text', 'blocks #N', 'nothing']);
    t('⭐ (b) the line may be a list item, decorated and cased as written — and neither the label\'s case nor a decorated source is an escape', [gatePlan({ lines: [FLEET, '- **If-never-done:** `Eval` — the nightly round reds'], labels: P3 }).ok, gatePlan({ lines: [FLEET], labels: ['Priority:P3'] }).ok, gatePlan({ lines: ['Filing gate: ① · Source: `fleet`'], labels: P3 }).ok], [true, false, false]);
    t('⭐ (b) control: the same silent body plans at another grade, under another source, and with no label at all', [gatePlan({ lines: [FLEET], labels: ['priority:p2', 'pm:queue'] }).ok, gatePlan({ lines: ['Filing gate: ④ · Source: topic #7'], labels: P3 }).ok, gatePlan({ lines: ['Filing gate: ③ · Source: maintainer, 「开卡，p3」'], labels: P3 }).ok, gatePlan({ lines: [FLEET] }).ok], [true, true, true, true]);
    t('⭐ (b) boundary: a body stating NO source, or a word outside the rule\'s three, is not read as fleet at this door — triage\'s first touch corrects it', [gatePlan({ lines: ['Filing gate: ①'], labels: P3 }).ok, gatePlan({ lines: ['Filing gate: ① · Source: seat 5, the L1 of the landing PR'], labels: P3 }).ok], [true, true]);

    // (c) a gate ③ line carries the maintainer's words
    const unquoted = gatePlan({ lines: ['Filing gate: ③ · Source: contract record on the landing PR, nits N2 and N3'] });
    t('⛔ (c) a `Filing gate: ③` line quoting no maintainer word is refused — usage', [unquoted.ok, unquoted.errors.length, planRefusalExit(unquoted)], [false, 1, EXIT_USAGE], unquoted.errors.join(' | '));
    t('…the prescription says what ③ is, how the words are written, and where a review follow-up goes instead', said(unquoted, 'quotes no maintainer word', 'a task the maintainer directed', '「…」', ...REVIEW_ITEM_OUTCOMES, '①, ② or ④'), true, unquoted.errors.join(' | '));
    t('⛔ (c) decoration, case, a full-width colon, an empty quotation and a quotation on a LATER line are no escape', [gatePlan({ lines: ['Filing gate: **③ a review follow-up** · Source: fleet'] }).ok, gatePlan({ lines: ['filing gate：③ 「 」'] }).ok, gatePlan({ lines: ['Filing gate: ③ maintainer-directed', 'He said 「同意」 in the review thread.'] }).ok], [false, false, false]);
    t('⭐ (c) a ③ line carrying his words plans, plain or decorated; another class owes no quotation, and a line that only MENTIONS the gate is no gate line', [gatePlan({ lines: ['Filing gate: ③ maintainer-directed · Source: maintainer, the review thread: 「同意」'] }).ok, gatePlan({ lines: ['Filing gate: **③ a task the maintainer directed** · Source: maintainer: 「开卡，p2」'] }).ok, gatePlan({ lines: ['Filing gate: ① a defect with a repro · Source: fleet'] }).ok, gatePlan({ lines: ['The rule: a `Filing gate: ③` line quotes him.'] }).ok], [true, true, true, true]);

    const all = gatePlan({ title: 'review follow-ups of PR 12', lines: ['Filing gate: ③ a review follow-up · Source: fleet'], labels: P3 });
    t('a card breaking all three hears all three in one refusal, in the order (a) (b) (c)', [all.errors.length, all.errors[0]?.startsWith('the title names'), all.errors[1]?.startsWith('the card is `Source: fleet`'), all.errors[2]?.startsWith('the body\'s `Filing gate: ③` line')], [3, true, true, true], all.errors.join(' | '));
    t('⛔ no prescription carries a tracker number — the lesson is in the text', [list, silent, nothing, offArea, offVocabulary[0], unquoted].every((p) => !/#\d/u.test(p.errors.join(' '))));
    const own = readReal(SELF_PATH, 'utf8');
    t('structural: the rules are issue-create.filing-gate.mjs\'s, imported and asked once in planFrom — ⛔ never restated here', /import \{[^}]*\bfilingGateRefusals\b[^}]*\} from '\.\/issue-create\.filing-gate\.mjs';/u.test(own) && /errors\.push\(\.\.\.filingGateRefusals\(/u.test(own) && !/function\s+(filingGateRefusals|ifNeverDoneRefusal|gateThreeQuoteRefusal|reviewFollowUpTitleRefusal)\b/u.test(own));
    const gateDir = mkdtempSync(join(tmpdir(), 'issue-create-gate-'));
    try {
      writeFileSync(join(gateDir, 'b.md'), `${SIG}\n\n${FLEET}\n\nA body.\n`, 'utf8');
      const cli = spawnSync(process.execPath, [SELF_PATH, '--dry-run', '--repo', 'o/r', '--title', 'review follow-ups of PR 12', '--body-file', join(gateDir, 'b.md'), '--label', 'priority:p3'], {
        encoding: 'utf8',
        env: { ...process.env, OS_PM_WRITE_PACE_FILE: join(gateDir, 'pace.jsonl'), GITHUB_TOKEN: 'ghs_FixtureTokenNotRealAtAll0000000000000', GH_TOKEN: '', HTTPS_PROXY: '', https_proxy: '' },
      });
      t('⛔ the CLI refuses on a DRY RUN too — usage, both refusals named on stderr, nothing printed as sent, nothing paced', [cli.status, cli.stderr.includes('the title names a per-PR review follow-up list card'), cli.stderr.includes('carries no `If-never-done:` line'), cli.stdout.includes('NOTHING was sent'), existsSync(join(gateDir, 'pace.jsonl'))], [EXIT_USAGE, true, true, false, false], cli.stderr.slice(-300));
    } finally {
      rmSync(gateDir, { recursive: true, force: true });
    }
  }

  // ── the analysis tier ─────────────────────────────────────────────────────
  battery('the analysis tier: a card body that is a decision analysis declaring CONTRACT_REVIEW_TIER is planned only on a transcript verify-review-tier.mjs passes, or on the declared line where the host keeps none — post-stamped\'s own judge; another tier, a body that is no analysis and a body quoting a record are untouched');
  {
    const tierDir = mkdtempSync(join(tmpdir(), 'issue-create-tier-'));
    try {
      const turn = (model) => JSON.stringify({ type: 'assistant', requestedModel: model, message: { role: 'assistant', model, content: [] } });
      const atTier = join(tierDir, 'at-tier.output');
      const offTier = join(tierDir, 'off-tier.output');
      writeFileSync(atTier, [JSON.stringify({ type: 'user', message: { role: 'user', content: 'analyse' } }), turn(CONTRACT_REVIEW_TIER), turn(CONTRACT_REVIEW_TIER)].join('\n'));
      writeFileSync(offTier, [turn(CONTRACT_REVIEW_TIER), turn('other-model-for-the-self-test')].join('\n'));
      const analysis = (tier) => `${SIG}\n## 维护者速读\n- 问题:一句话。\n\nServed-tier: \`${tier}\`\nAnalysed-by: \`session_01AnalysisFixture9Qx\`\n\n${DECISION_FACET_MARKER}\n- ① 项目长远合理性:不扩大特例。\n`;
      const tierFiles = { 't.txt': 'A decision card', 'at.md': analysis(CONTRACT_REVIEW_TIER_NAME), 'default.md': analysis('TIER_DEFAULT'), 'plain.md': `${SIG}\nA note: Served-tier: \`${CONTRACT_REVIEW_TIER_NAME}\` is what analyses carry.\n`,
        'quoted-record.md': `${SIG}\nThe record below was refused by the guard:\n\n## Contract review\n\nServed-tier: \`${CONTRACT_REVIEW_TIER_NAME}\`\nLocal-runs: none\n\n**VERDICT: PASS**\n`,
        'fenced-record.md': `${SIG}\nThe record:\n\n\`\`\`\n## Contract review\nServed-tier: \`${CONTRACT_REVIEW_TIER_NAME}\`\n\`\`\`\n`,
        'analysis-quoting.md': `${analysis(CONTRACT_REVIEW_TIER_NAME)}\n\`\`\`\n## Contract review\nServed-tier: \`TIER_DEFAULT\`\n\`\`\`\n` };
      const tierRead = (p) => {
        if (!(p in tierFiles)) throw new Error('ENOENT');
        return tierFiles[p];
      };
      const plan = (...extra) => planFrom(parseArgs(['--title-file', 't.txt', '--body-file', ...extra]), { read: tierRead, env });
      const none = plan('at.md');
      t('⛔ an at-tier analysis body with no --tier-evidence is refused before any request, naming the analysis and the option', !none.ok && none.errors.some((e) => e.startsWith('issue-create: REFUSED — this decision analysis') && e.includes('--tier-evidence')));
      t('⭐ …and the same body is planned on a transcript served at the tier throughout', plan('at.md', `--tier-evidence=${atTier}`).ok, true, plan('at.md', `--tier-evidence=${atTier}`).errors.join(' | '));
      t('⛔ a transcript with one turn off the tier is refused', plan('at.md', '--tier-evidence', offTier).ok, false);
      t('⛔ no refusal carries a model identifier or the evidence path', [none, plan('at.md', '--tier-evidence', offTier)].every((p) => !p.errors.join(' ').includes(CONTRACT_REVIEW_TIER) && !p.errors.join(' ').includes(tierDir)));
      t('⭐ an analysis body at TIER_DEFAULT is untouched, with no evidence', plan('default.md').ok);
      t('⭐ a body that is no analysis is untouched, with no evidence', plan('plain.md').ok);
      t('⛔ --tier-evidence= with no path is refused, never read as absent', plan('default.md', '--tier-evidence=').errors.some((e) => e.includes('names no file')));
      const own = readReal(SELF_PATH, 'utf8');
      t('structural: the judge is post-stamped.mjs\'s analysis half, imported — ⛔ never restated here, and ⛔ never the record half', /import \{[^}]*\banalysisTierEvidenceRefusal\b[^}]*\} from '\.\/post-stamped\.mjs';/u.test(own) && !/function\s+(analysisTierEvidenceRefusal|recordTierEvidenceRefusal|readDecisionAnalysisTier)\b/u.test(own) && !/\brecordTierEvidenceRefusal\(/u.test(own));
      t('⭐ a card body QUOTING a `## Contract review` record with an at-tier line is planned with no evidence — bare or fenced', plan('quoted-record.md').ok && plan('fenced-record.md').ok, true, [...plan('quoted-record.md').errors, ...plan('fenced-record.md').errors].join(' | '));
      t('⛔ …while an analysis body that quotes a fenced record is still judged on its own at-tier line', plan('analysis-quoting.md').ok === false && plan('analysis-quoting.md', `--tier-evidence=${atTier}`).ok === true);
      // Ruling record 7471244792 (7463159328 on the analysis half): the declared line, on a fake HOME either way (post-stamped's pins, on a new card).
      const { mkdirSync } = await import('node:fs');
      tierFiles['declared.md'] = analysis(CONTRACT_REVIEW_TIER_NAME).replace(/^(Served-tier: .*)$/mu, `$1\n${TIER_DECLARED_LINE}`);
      const bareHome = join(tierDir, 'home-bare');
      mkdirSync(join(bareHome, '.claude', 'projects', '-home-user'), { recursive: true });
      const keptHome = join(tierDir, 'home-kept');
      mkdirSync(join(keptHome, '.claude', 'projects', '-home-user'), { recursive: true });
      writeFileSync(join(keptHome, '.claude', 'projects', '-home-user', 'SESSION.jsonl'), '{}\n');
      const onHome = (home, fn) => {
        const saved = [process.env.HOME, process.env.CLAUDE_CONFIG_DIR];
        process.env.HOME = home;
        delete process.env.CLAUDE_CONFIG_DIR;
        try {
          return fn();
        } finally {
          if (saved[0] === undefined) delete process.env.HOME; else process.env.HOME = saved[0];
          if (saved[1] !== undefined) process.env.CLAUDE_CONFIG_DIR = saved[1];
        }
      };
      t('⭐ DECLARED: on a host that keeps no session transcript, an analysis body carrying the line right under `Served-tier:` is planned with NO --tier-evidence', onHome(bareHome, () => plan('declared.md').ok), true, onHome(bareHome, () => plan('declared.md').errors.join(' | ')));
      t('⛔ …on a host that KEEPS a session transcript it is refused, saying why; beside --tier-evidence it is refused whatever the transcript reads', onHome(keptHome, () => plan('declared.md').errors.some((e) => e.startsWith('issue-create: REFUSED — this decision analysis') && e.includes('keeps a session transcript'))) && onHome(bareHome, () => [atTier, offTier].every((ev) => plan('declared.md', `--tier-evidence=${ev}`).errors.some((e) => e.includes('says no transcript was judged')))));
    } finally {
      rmSync(tierDir, { recursive: true, force: true });
    }
  }

  // ── the signature ─────────────────────────────────────────────────────────
  battery('the signature: a card body opens with the seat\'s signature line, or the plan is refused before any request');
  {
    const plan = (file) => planFrom(parseArgs(['--title', 'x', '--body-file', file]), { read, env });
    const unsigned = plan('unsigned.md');
    t('an unsigned body is refused — the plan is not ok', unsigned.ok, false);
    t('…and the refusal names the shape to write and the line it read', unsigned.errors.some((e) => e.includes('no signature line') && e.includes('LANE@ACCOUNT · ACCOUNT · SESSION') && e.includes('`Evidence: a repro.`')));
    t('a signed body plans, and the signature is SENT as written — nothing stripped, nothing inserted', [plan('body.md').ok, plan('body.md').payload.body.split('\n')[0]], [true, SIG]);
    t('a near miss (hyphens for the ` · ` separator) is refused, and named as one', plan('near-miss.md').errors.some((e) => e.includes('reads like a signature and is not one')));
    t('⭐ both seat marks are accepted: a body signed `LANE@ACCOUNT` plans as one signed `LANE#N` does, sent as written', [plan('account-seat.md').ok, plan('account-seat.md').payload.body.split('\n')[0], plan('body.md').ok], [true, 'repo:objectstack@os-justin · os-justin · session_01ABCDEFGHJKMNPQRSTVWXYZ', true]);
    t('⛔ account X signing account Y\'s seat is refused as a near miss — never posted as Y\'s seat', [plan('account-seat-other.md').ok, plan('account-seat-other.md').errors.some((e) => e.includes('reads like a signature and is not one') && e.includes('only that same account signs'))], [false, true]);
    t('⛔ a signature on a LATER line is not a signature: the first non-empty line decides', plan('second-line.md').ok, false);
    const both = plan('unsigned-stamped.md').errors;
    t('a body breaking BOTH rules hears both, in one refusal', [both.some((e) => e.includes('{{NOW}}')), both.some((e) => e.includes('no signature line'))], [true, true]);
    t('an empty body is told it is empty, once — not also unsigned', plan('empty.md').errors.filter((e) => e.includes('body is empty') || e.includes('signature')).length, 1);
    const dir2 = mkdtempSync(join(tmpdir(), 'issue-create-sig-'));
    try {
      writeFileSync(join(dir2, 'u.md'), 'A body.\n', 'utf8');
      const cli = spawnSync(process.execPath, [SELF_PATH, '--dry-run', '--repo', 'o/r', '--title', 'Dry', '--body-file', join(dir2, 'u.md')], {
        encoding: 'utf8',
        env: { ...process.env, OS_PM_WRITE_PACE_FILE: join(dir2, 'pace.jsonl'), GITHUB_TOKEN: 'ghs_FixtureTokenNotRealAtAll0000000000000', GH_TOKEN: '', HTTPS_PROXY: '', https_proxy: '' },
      });
      t('⛔ the CLI refuses an unsigned body on a DRY RUN too — usage, nothing printed as sent, nothing paced', [cli.status, cli.stdout.includes('NOTHING was sent'), existsSync(join(dir2, 'pace.jsonl'))], [EXIT_USAGE, false, false], cli.stderr.slice(-300));
    } finally {
      rmSync(dir2, { recursive: true, force: true });
    }
  }

  const dir = mkdtempSync(join(tmpdir(), 'issue-create-'));
  try {
    // One pace file PER CASE: a stop marker one answer writes must not refuse
    // the next case's POST — except in the case that pins exactly that.
    let paceCase = 0;
    const paceFile = join(dir, 'pace-0.jsonl');
    const paceFor = (file) => ({
      file,
      env: { OS_PM_WRITE_MIN_GAP_MS: '0' },
      log: () => {},
      exit: (code) => {
        throw Object.assign(new Error(`throttle refused with exit ${code}`), { throttleExit: code });
      },
    });
    const TOKEN_FIXTURE = 'ghs_FixtureTokenNotRealAtAll0000000000000';
    const plan = planFrom(parseArgs(['--repo', 'o/r', '--title-file', 'title.txt', '--body-file', 'body.md', '--label', 'pm:queue']), { read, env });
    const platform = (answers, seen) => async (url, init) => {
      const u = new URL(url);
      const call = `${init?.method ?? 'GET'} ${u.pathname}`;
      seen.push({ call, body: init?.body ? JSON.parse(init.body) : null, auth: init?.headers?.authorization ?? '' });
      const a = answers[call] ?? { status: 404, json: { message: 'Not Found' } };
      if (a.throws) throw new Error(a.throws);
      // The platform sends the quota header on every answer; an answer that
      // omits it is what `classifyHttp` reads as "exhausted", so the fake
      // sends a live quota unless the case says otherwise.
      return { status: a.status, headers: new Headers({ 'x-ratelimit-remaining': '4999', ...(a.headers ?? {}) }), json: async () => a.json };
    };
    const happy = {
      'POST /repos/o/r/issues': { status: 201, json: { number: 12, html_url: 'https://github.test/o/r/issues/12', user: { login: 'objectstack-fleet[bot]' } } },
      'GET /repos/o/r/issues/12': { status: 200, json: { number: 12, title: plan.payload.title, state: 'open', labels: [{ name: 'pm:queue' }] } },
    };
    const DIRECT_ROUTE = { requested: 'direct', transport: 'direct', reason: 'self-test: direct', error: null, session: null };
    const drive = async (answers, { file, route, send, now, plan: planOverride } = {}) => {
      const seen = [];
      const pace = paceFor(file ?? join(dir, `pace-${paceCase++}.jsonl`));
      try {
        const r = await createIssue(planOverride ?? plan, { fetch: platform(answers, seen), token: TOKEN_FIXTURE, pace, route: route ?? DIRECT_ROUTE, send, now });
        return { ...r, seen, pace };
      } catch (e) {
        if (e?.throttleExit === undefined) throw e;
        return { exitCode: e.throttleExit, number: null, url: null, author: null, lines: [], seen, pace, throttled: true };
      }
    };

    // ── the transport ───────────────────────────────────────────────────────
    battery('the transport: a fake platform, and what each answer does to the exit code');
    {
      const ok = await drive(happy, { file: paceFile });
      t('a 201 and a matching read-back is exit 0, and the number, URL and actor are printed', [ok.exitCode, ok.number, ok.lines.some((l) => l.includes('created #12') && l.includes('objectstack-fleet[bot]'))], [EXIT_OK, 12, true]);
      t('the POST carries the payload the plan built, and the bearer token', [ok.seen[0].body, ok.seen[0].auth], [plan.payload, `Bearer ${TOKEN_FIXTURE}`]);
      t('…then exactly one read-back GET', ok.seen.map((s) => s.call), ['POST /repos/o/r/issues', 'GET /repos/o/r/issues/12']);
      const mismatch = await drive({ ...happy, 'GET /repos/o/r/issues/12': { status: 200, json: { number: 12, title: 'something else' } } });
      t('a read-back that disagrees is exit 4, with the number still printed', [mismatch.exitCode, mismatch.number], [EXIT_READ_BACK_MISMATCH, 12]);
      const refused = await drive({ ...happy, 'POST /repos/o/r/issues': { status: 403, json: { message: 'Resource not accessible by integration' } } });
      t('a 403 is a platform refusal (exit 5) carrying the platform\'s own sentence', [refused.exitCode, refused.lines.some((l) => l.includes('Resource not accessible'))], [EXIT_PLATFORM_REFUSAL, true]);
      const exhausted = await drive({ ...happy, 'POST /repos/o/r/issues': { status: 403, headers: { 'x-ratelimit-remaining': '0' }, json: { message: 'API rate limit exceeded' } } });
      t('a 403 with the quota exhausted is a PREREQUISITE failure (exit 3) that binds the identity', [exhausted.exitCode, exhausted.lines.some((l) => l.includes('binds the IDENTITY'))], [EXIT_PREREQUISITE, true]);
      const afterMarker = await drive(happy, { file: exhausted.pace.file });
      t('…and the stop marker that answer wrote refuses the NEXT create before it leaves (exit 10, no request)', [afterMarker.exitCode, afterMarker.throttled, afterMarker.seen.length], [EXIT_WRITE_PACE_REFUSED, true, 0]);
      const unprocessable = await drive({ ...happy, 'POST /repos/o/r/issues': { status: 422, json: { message: 'Validation Failed' } } });
      t('a 422 is a platform refusal too', unprocessable.exitCode, EXIT_PLATFORM_REFUSAL);
      const down = await drive({ ...happy, 'POST /repos/o/r/issues': { throws: 'ECONNRESET' } });
      t('an unreachable platform is exit 3, and the lease it held was released on the way out', [down.exitCode, existsSync(`${down.pace.file}.lease`)], [EXIT_PREREQUISITE, false]);
      const noToken = await createIssue(plan, { fetch: platform(happy, []), token: '', pace: paceFor(join(dir, 'pace-none.jsonl')) });
      t('no token is exit 3 before any request, naming with-fleet.sh', [noToken.exitCode, noToken.lines[0].includes('with-fleet.sh')], [EXIT_PREREQUISITE, true]);
    }

    // ── retired lane aliases ────────────────────────────────────────────────
    battery('the retired lane aliases: a domain:engine / services / cli / rest --label is sent as domain:server on either transport, the dry run and the read-back say so, a live domain:* label passes untouched, and nothing is refused');
    {
      const lanePlan = (...labels) => planFrom(parseArgs(['--repo', 'o/r', '--title-file', 'title.txt', '--body-file', 'body.md', ...labels.flatMap((l) => ['--label', l])]), { read, env });
      t('each retired spelling is sent as domain:server, and the plan stays ok', ['domain:engine', 'domain:services', 'domain:cli', 'domain:rest'].map((l) => [lanePlan(l).ok, lanePlan(l).payload.labels.join(), lanePlan(l).laneRewrites.map((r) => r.from).join()]), [[true, 'domain:server', 'domain:engine'], [true, 'domain:server', 'domain:services'], [true, 'domain:server', 'domain:cli'], [true, 'domain:server', 'domain:rest']]);
      t('beside domain:server the alias collapses into it, order kept for the rest', lanePlan('pm:queue', 'domain:engine', 'domain:server').payload.labels, ['pm:queue', 'domain:server']);
      t('control: a live domain:* label and a non-lane label pass untouched, no rewrite row', [lanePlan('domain:spec', 'pm:queue').payload.labels, lanePlan('domain:spec', 'pm:queue').laneRewrites], [['domain:spec', 'pm:queue'], []]);
      t('the dry run names the rewrite beside the labels it will send', dryRunText(lanePlan('domain:engine')).split('\n').filter((l) => l.includes('domain:')), ['  labels    : domain:server', '  rewritten : label domain:engine → domain:server (retired alias)']);
      const engine = lanePlan('domain:engine', 'pm:queue');
      const laneAnswers = { ...happy, 'GET /repos/o/r/issues/12': { status: 200, json: { number: 12, title: engine.payload.title, state: 'open', labels: [{ name: 'domain:server' }, { name: 'pm:queue' }] } } };
      const direct = await drive(laneAnswers, { plan: engine });
      t('direct: the POST carries domain:server, exit 0', [direct.exitCode, direct.seen[0].body.labels], [EXIT_OK, ['domain:server', 'pm:queue']]);
      t('…and the read-back line says the rewrite', direct.lines.some((l) => l.startsWith('  read-back:') && l.includes('labels domain:server, pm:queue (label domain:engine → domain:server (retired alias)).')), true, direct.lines.join(' | '));
      const plainBack = await drive(happy);
      t('control: a plan with no alias reads back with no rewrite words', plainBack.lines.some((l) => l.includes('retired alias')), false);
      const relayed = [];
      const relaySend = async (payload) => {
        relayed.push(payload);
        return { ok: true, state: 'success', run: { id: 1, url: 'https://github.test/run/1' }, annotations: { rows: [{ action: 1, op: 'issue_create', number: 12, url: 'https://github.test/objectstack-ai/objectstack/issues/12' }] } };
      };
      const ORG = 'objectstack-ai/objectstack';
      const orgEngine = planFrom(parseArgs(['--repo', ORG, '--title-file', 'title.txt', '--body-file', 'body.md', '--label', 'domain:engine', '--label', 'pm:queue']), { read, env });
      const orgAnswers = { [`GET /repos/${ORG}/issues/12`]: { status: 200, json: { number: 12, title: orgEngine.payload.title, state: 'open', labels: [{ name: 'domain:server' }, { name: 'pm:queue' }] } } };
      const viaRelay = await drive(orgAnswers, { plan: orgEngine, route: { requested: 'dispatch', transport: 'dispatch', reason: 'self-test: dispatch', error: null, session: 'session_01ABCDEFGHJKMNPQRSTVWXYZ' }, send: relaySend });
      t('relay: the ONE dispatch carries domain:server, and the read-back line says the rewrite', [viaRelay.exitCode, relayed[0]?.actions?.[0]?.labels, viaRelay.lines.some((l) => l.startsWith('  read-back:') && l.includes('(retired alias)'))], [EXIT_OK, ['domain:server', 'pm:queue'], true], viaRelay.lines.join(' | '));
    }

    // ── dry-run ─────────────────────────────────────────────────────────────
    battery('dry-run: no request leaves, and the plan is printed');
    {
      writeFileSync(join(dir, 'b.md'), `${SIG}\nA body.\n`, 'utf8');
      const spawned = spawnSync(process.execPath, [SELF_PATH, '--dry-run', '--repo', 'o/r', '--title', 'Dry', '--body-file', join(dir, 'b.md')], {
        encoding: 'utf8',
        env: { ...process.env, OS_PM_WRITE_PACE_FILE: join(dir, 'dry-pace.jsonl'), GITHUB_TOKEN: TOKEN_FIXTURE, GH_TOKEN: '', HTTPS_PROXY: '', https_proxy: '' },
      });
      t('--dry-run exits 0 and prints the request it did not send', [spawned.status, spawned.stdout.includes('NOTHING was sent') && spawned.stdout.includes('POST /repos/o/r/issues')], [0, true], spawned.stderr.slice(-300));
      t('…and the throttle recorded nothing: a dry run makes no write', existsSync(join(dir, 'dry-pace.jsonl')), false);
      t('a refused plan is usage, printed, and nothing is sent', spawnSync(process.execPath, [SELF_PATH, '--dry-run', '--repo', 'o/r', '--title', 'x'], { encoding: 'utf8', env: { ...process.env, HTTPS_PROXY: '', https_proxy: '' } }).status, EXIT_USAGE);
      const kindCli = spawnSync(process.execPath, [SELF_PATH, '--dry-run', '--repo', 'o/r', '--title', 'Dry', '--body-file', join(dir, 'b.md'), '--label', 'PM:AWAITING-MERGE'], {
        encoding: 'utf8',
        env: { ...process.env, OS_PM_WRITE_PACE_FILE: join(dir, 'kind-pace.jsonl'), GITHUB_TOKEN: TOKEN_FIXTURE, GH_TOKEN: '', HTTPS_PROXY: '', https_proxy: '' },
      });
      t('⛔ a PR-only label (PM:AWAITING-MERGE, any case) is refused on a dry run too — usage, the rule quoted, nothing printed as sent, nothing paced', [kindCli.status, kindCli.stderr.includes(KIND_RULE_AWAITING_MERGE_PR_ONLY), kindCli.stdout.includes('NOTHING was sent'), existsSync(join(dir, 'kind-pace.jsonl'))], [EXIT_USAGE, true, false, false], kindCli.stderr.slice(-300));
    }

    // ── the relay transport ─────────────────────────────────────────────────
    battery('the relay transport: ONE dispatch carrying the create, the card found by title since the dispatch, and an accepted dispatch with no run UNCONFIRMED under auto too — never the direct POST');
    {
      const SESSION = 'session_01ABCDEFGHJKMNPQRSTVWXYZ';
      const NOW = Date.UTC(2026, 8, 22, 9, 4, 0);
      const dispatchRoute = (requested = 'dispatch') => ({ requested, transport: 'dispatch', reason: 'self-test: dispatch', error: null, session: SESSION });
      const RUN = { id: 42, url: 'https://github.test/run/42', status: 'completed', conclusion: 'success' };
      const outcome = (state, extra = {}) => async (payload) => ({ state, ok: state === 'success', status: state === 'refused' ? 404 : 204, verdict: state === 'refused' ? 'refusal' : 'ok', requestId: payload.request_id, startMs: 1, ceilingMs: 2, run: state === 'no-run' || state === 'refused' ? null : RUN, detail: '', ...extra });
      // The relay only serves the organization the App is installed on, so these cases target a repo of it.
      const ORG_REPO = 'objectstack-ai/objectstack';
      const orgPlan = planFrom(parseArgs(['--repo', ORG_REPO, '--title-file', 'title.txt', '--body-file', 'body.md', '--label', 'pm:queue']), { read, env });
      const orgHappy = {
        [`POST /repos/${ORG_REPO}/issues`]: { status: 201, json: { number: 12, html_url: `https://github.test/${ORG_REPO}/issues/12`, user: { login: 'objectstack-fleet[bot]' } } },
        [`GET /repos/${ORG_REPO}/issues/12`]: { status: 200, json: { number: 12, title: orgPlan.payload.title, state: 'open', labels: [{ name: 'pm:queue' }] } },
      };
      const listing = (rows) => ({ [`GET /repos/${ORG_REPO}/issues`]: { status: 200, json: rows } });
      const created = { number: 12, title: orgPlan.payload.title, html_url: `https://github.test/${ORG_REPO}/issues/12`, user: { login: 'objectstack-fleet[bot]' }, created_at: new Date(NOW + 5000).toISOString() };
      const sentPayloads = [];
      const ok = await drive({ ...orgHappy, ...listing([{ ...created, number: 13, title: 'another card', created_at: new Date(NOW + 9000).toISOString() }, created]) }, {
        plan: orgPlan,
        route: dispatchRoute(),
        now: () => NOW,
        send: async (p) => {
          sentPayloads.push(p);
          return outcome('success')(p);
        },
      });
      t('under dispatch ONE payload carries the create — title, body, labels — with the session and the target', [sentPayloads.length, sentPayloads[0]?.session, sentPayloads[0]?.repo, sentPayloads[0]?.actions], [1, SESSION, ORG_REPO, [{ op: 'issue_create', title: orgPlan.payload.title, body: orgPlan.payload.body, labels: ['pm:queue'] }]]);
      t('…no POST left this process; the card was found by title among issues created since the dispatch, then read back', [ok.exitCode, ok.number, ok.seen.map((s) => s.call)], [EXIT_OK, 12, [`GET /repos/${ORG_REPO}/issues`, `GET /repos/${ORG_REPO}/issues/12`]], ok.lines.join(' | '));
      t('…and the actor printed is the bot the relay wrote as', ok.lines.some((l) => l.includes('objectstack-fleet[bot]') && l.includes('via the relay run')));
      const notFound = await drive({ ...orgHappy, ...listing([]) }, { plan: orgPlan, route: dispatchRoute(), now: () => NOW, send: outcome('success') });
      t('a run that succeeded but no card carrying the title since the dispatch is exit 6 UNCONFIRMED, never a second dispatch', [notFound.exitCode, notFound.lines.some((l) => l.includes('UNCONFIRMED'))], [EXIT_UNCONFIRMED, true]);
      const timedOut = await drive(orgHappy, { plan: orgPlan, route: dispatchRoute(), send: outcome('timeout', { run: { ...RUN, status: 'in_progress', conclusion: null } }) });
      t('a run that did not complete within the ceiling is exit 6 with the run url, and no POST left', [timedOut.exitCode, timedOut.lines.join('\n').includes('https://github.test/run/42'), timedOut.seen.length], [EXIT_UNCONFIRMED, true, 0]);
      const noRunExplicit = await drive(orgHappy, { plan: orgPlan, route: dispatchRoute('dispatch'), send: outcome('no-run') });
      t('under an EXPLICIT dispatch, no run is exit 6 — no fall-back', [noRunExplicit.exitCode, noRunExplicit.seen.length], [EXIT_UNCONFIRMED, 0]);
      const noRunAuto = await drive(orgHappy, { plan: orgPlan, route: dispatchRoute('auto'), send: outcome('no-run') });
      t('⛔ under AUTO, an accepted dispatch with no run is exit 6 UNCONFIRMED too — no number, and ZERO requests after it: no POST, no read-back', [noRunAuto.exitCode, noRunAuto.number, noRunAuto.seen.map((s) => s.call)], [EXIT_UNCONFIRMED, null, []]);
      t('…the answer an EXPLICIT dispatch gives, in the shared UNCONFIRMED sentence (go READ, never re-run blind)', [noRunAuto.exitCode === noRunExplicit.exitCode, noRunAuto.relay ? noRunAuto.lines.includes(unconfirmedText(noRunAuto.relay, 'issue-create')) : false], [true, true]);
      const failedRun = await drive(orgHappy, { plan: orgPlan, route: dispatchRoute('auto'), send: outcome('failure', { run: { ...RUN, conclusion: 'failure' }, detail: 'conclusion failure' }) });
      t('⛔ a run that FAILED is never fallen back from, even under auto: exit 5, no POST', [failedRun.exitCode, failedRun.seen.length], [EXIT_PLATFORM_REFUSAL, 0]);

      // ── the relay annotation ──────────────────────────────────────────────
      battery("the relay annotation: the number the relay run's annotation carries is read first — the card read back at it with NO list; absent, the title finds it as before; the read-back still judges the annotated card");
      {
        const URL12 = `https://github.test/${ORG_REPO}/issues/12`;
        // The run's annotation, spelled and parsed by the relay's own pair and matched by its own matcher — what `sendFleetWrite` hands on.
        const annotated = (number = 12) => async (p) => {
          const parsed = [parseRelayAnnotation(relayAnnotationMessage({ action: 1, op: 'issue_create', number, url: `https://github.test/${ORG_REPO}/issues/${number}` }))];
          const { rows, ignored } = matchRunAnnotations(p, parsed);
          return outcome('success', { annotations: { state: 'read', rows, ignored, why: '' } })(p);
        };
        const withBot = { ...orgHappy, [`GET /repos/${ORG_REPO}/issues/12`]: { status: 200, json: { number: 12, title: orgPlan.payload.title, state: 'open', labels: [{ name: 'pm:queue' }], user: { login: 'objectstack-fleet[bot]' } } } };
        // A list that would NOT find the card (the measured lag): only the annotation can.
        const lagging = listing([{ ...created, number: 13, title: 'another card' }]);
        const named = await drive({ ...withBot, ...lagging }, { plan: orgPlan, route: dispatchRoute(), now: () => NOW, send: annotated() });
        t("⭐ the annotation names #12: exit 0 on #12 with its url, read back once — and the issue list is NEVER read, so its lag cannot reach this", [named.exitCode, named.number, named.url, named.seen.map((s) => s.call)], [EXIT_OK, 12, URL12, [`GET /repos/${ORG_REPO}/issues/12`]], named.lines.join(' | '));
        t('…the transcript says the number came from the run\'s annotation, and the author is read off the card', [named.lines.some((l) => l.includes('created #12') && l.includes("the number from the run's annotation")), named.author], [true, 'objectstack-fleet[bot]']);
        const control = await drive({ ...withBot, ...lagging }, { plan: orgPlan, route: dispatchRoute(), now: () => NOW, send: outcome('success', { annotations: { state: 'read', rows: [], ignored: [], why: '' } }) });
        t('the control — no annotation, the same lagging list — is UNCONFIRMED (6): exactly what the annotation spares', [control.exitCode, control.seen.map((s) => s.call)], [EXIT_UNCONFIRMED, [`GET /repos/${ORG_REPO}/issues`]]);
        const absent = await drive({ ...orgHappy, ...listing([created]) }, { plan: orgPlan, route: dispatchRoute(), now: () => NOW, send: outcome('success', { annotations: { state: 'unread', rows: [], ignored: [], why: 'GET /jobs -> HTTP 403' } }) });
        t('absent (the annotations unreadable): the title finds the card on the list, exactly as before', [absent.exitCode, absent.number, absent.seen.map((s) => s.call)], [EXIT_OK, 12, [`GET /repos/${ORG_REPO}/issues`, `GET /repos/${ORG_REPO}/issues/12`]]);
        const disagrees = await drive({ ...orgHappy, [`GET /repos/${ORG_REPO}/issues/12`]: { status: 200, json: { number: 12, title: 'something else' } } }, { plan: orgPlan, route: dispatchRoute(), now: () => NOW, send: annotated() });
        t('the annotated card is still judged: another title on #12 is exit 4, the number printed', [disagrees.exitCode, disagrees.number], [EXIT_READ_BACK_MISMATCH, 12]);
      }
    }

    // ── the wiring ──────────────────────────────────────────────────────────
    battery('the wiring: both halves around the one POST, on the write verb only');
    {
      const { WIRED_WRITE_TOOLS } = await import('./write-pace.mjs');
      const own = readReal(SELF_PATH, 'utf8');
      t('write-pace lists this file among the wired write tools', WIRED_WRITE_TOOLS.includes('scripts/pm/issue-create.mjs'));
      t('this file calls both halves, guarded by the write-verb predicate', own.includes('paceWrite(') && own.includes('noteResponse(') && own.includes('isWriteMethod('));
      const records = readReal(paceFile, 'utf8');
      t('the POSTs above were paced; the read-backs were not', [records.includes('issue-create POST'), records.includes('issue-create GET')], [true, false]);
      t('⛔ and the token never reached the throttle\'s log', records.includes(TOKEN_FIXTURE), false);
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }

  battery(LEDGER_BATTERY);
  {
    const dir = mkdtempSync(join(tmpdir(), 'issue-create-ledger-'));
    try {
      const ledger = join(dir, 'round.jsonl');
      writeFileSync(join(dir, 't.md'), 'a title\n', 'utf8');
      const env = { ...process.env, PM_WRITE_LEDGER: ledger, GITHUB_TOKEN: '', GH_TOKEN: '', HTTPS_PROXY: '', https_proxy: '' };
      const noBody = spawnSync(process.execPath, [SELF_PATH, '--repo', 'o/r', '--title-file', join(dir, 't.md')], { encoding: 'utf8', env });
      const row = (() => {
        try {
          return JSON.parse(readReal(ledger, 'utf8').trim().split('\n')[0]);
        } catch {
          return {};
        }
      })();
      t('⭐ the ledger line: a refused filing appends tool, target (`owner/name#new` — no number exists yet), exit, class and the refusal\'s first line', [noBody.status, row.tool, row.target, row.exit, row.class, String(row.prescription).includes('a body is required')], [EXIT_USAGE, 'issue-create', 'o/r#new', EXIT_USAGE, 'refused', true]);
      t('…a dry run is booked dry', ledgerSpec(['--repo', 'o/r', '--dry-run']).dryRun, true);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
    const own = readReal(SELF_PATH, 'utf8');
    t('structural: the entrypoint runs main under the ONE writer (`round-open.mjs`), and the re-exec hands its line to the child', [/withWriteLedger\(ledgerSpec\(argv\), \(\) => main\(argv\)\)/u.test(own), /return ledgerDelegated\(rearmed\);/u.test(own), /function\s+withWriteLedger\b/u.test(own)], [true, true, false]);
  }

  // ── the floor, BEFORE the verdict ─────────────────────────────────────────
  const declared = Object.keys(SELF_TEST_BATTERIES);
  const floor = [];
  if (declared.length < SELF_TEST_BATTERY_FLOOR) {
    floor.push(`the battery ledger declares ${declared.length} batteries, below its floor of ${SELF_TEST_BATTERY_FLOOR} — a section that stopped being declared is a section nothing floors.`);
  }
  for (const [name, count] of batteryCases) {
    if (name in SELF_TEST_BATTERIES) continue;
    floor.push(`self-test battery "${name}" registered ${count} case(s) but is not declared in SELF_TEST_BATTERIES — an assertion attributed to no declared battery is one nothing floors.`);
  }
  for (const name of declared) {
    const count = batteryCases.get(name) ?? 0;
    if (count >= SELF_TEST_BATTERIES[name]) continue;
    floor.push(
      count === 0
        ? `self-test battery "${name}" DID NOT RUN — 0 cases registered, ${SELF_TEST_BATTERIES[name]} pinned. The verdict below would have claimed those cases hold.`
        : `self-test battery "${name}" registered ${count} case(s), below its pinned floor of ${SELF_TEST_BATTERIES[name]} — cases that used to run no longer do.`,
    );
  }
  for (const message of floor) cases.push({ name: message, ok: false, detail: '' });

  const failed = cases.filter((c) => !c.ok);
  for (const c of failed) console.error(`  ✗ ${c.name}${c.detail ? ` — ${c.detail}` : ''}`);
  if (failed.length) {
    console.error(`✗ issue-create self-test: ${failed.length} of ${cases.length} case(s) failed.`);
    selfTestReachedVerdict = true;
    return 1;
  }
  console.log(
    `✓ issue-create self-test: ${cases.length} cases pass across ${declared.length} batteries — prose from files and never argv, ` +
      "one title source, an area:* the North Star does not list refused, the filing gate's three refusals each with its prescription (a review follow-ups list title, a fleet p3 card answering no If-never-done, a gate ③ line quoting no maintainer word), a fake platform through every exit code, the relay run's annotation read first for the new number, a dry run that sends nothing, " +
      'and both halves of the throttle around the one POST.',
  );
  selfTestReachedVerdict = true;
  return 0;
}

// ---------------------------------------------------------------------------
// Dispatch
// ---------------------------------------------------------------------------

const USAGE = [
  'usage:',
  '  node scripts/pm/issue-create.mjs [--repo owner/name] (--title-file <path> | --title <text>) --body-file <path>',
  '                                   [--label <name>]… [--assignee <login>]… [--tier-evidence=PATH] [--json] [--dry-run]',
  '  node scripts/pm/issue-create.mjs --self-test',
  '',
  '  The body comes from a file, always; the title from a file by preference. A batch of N ≥ 5 cards is',
  '  announced first:  node scripts/pm/write-pace.mjs --announce-batch N --kind "issue-create POST"',
  '  OS_FLEET_TRANSPORT=direct|dispatch|auto (default auto): dispatch sends the create through the fleet-write relay as',
  "  objectstack-fleet[bot]; auto takes it in a cloud seat container (the seat's session is read from the container's",
  '  CLAUDE_CODE_REMOTE_SESSION_ID; OS_FLEET_SESSION overrides it — a local checkout, a test) and direct elsewhere.',
  '  A body that is a decision analysis (the four-facet marker outside code, or an `Analysed-by:` line) declaring',
  '  `Served-tier: CONTRACT_REVIEW_TIER` is REFUSED unless --tier-evidence=PATH names the analysing run\'s transcript and',
  '  `verify-review-tier.mjs` passes on it — the judge post-stamped.mjs gives a comment; the path stays local.',
  `  On a host that keeps no session transcript, \`${TIER_DECLARED_LINE}\` directly under the`,
  '  analysis\'s `Served-tier:` line stands in for it (ruling 7471244792); beside --tier-evidence, or where a transcript is kept, refused.',
  '  On the board docs/NORTH-STAR.md governs, the area:* labels must be exactly one its area table lists, or none.',
  '  The filing gate refuses a `review follow-ups of PR` title, a `Source: fleet` priority:p3 card with no `If-never-done:` line',
  '  (or one answering `nothing`, or outside its vocabulary), and a `Filing gate: ③` line quoting no maintainer word in 「…」.',
  `  Exits: 0 created and read back · ${EXIT_USAGE} usage · ${EXIT_PREREQUISITE} prerequisite · ${EXIT_READ_BACK_MISMATCH} read-back mismatch · ${EXIT_PLATFORM_REFUSAL} platform refused · ${EXIT_UNCONFIRMED} dispatched but UNCONFIRMED · ${EXIT_WRITE_PACE_REFUSED} throttle refused`,
].join('\n');

function rearmThroughProxy(args) {
  const plan = proxyRearmPlan({
    env: process.env,
    execArgv: process.execArgv,
    flagSupported: process.allowedNodeEnvironmentFlags.has(PROXY_FLAG),
    guard: PROXY_REARM_GUARD,
  });
  if (plan.hint) {
    console.error(`ℹ️  ${plan.reason}. A refusal below may be about the route, not this container.`);
    return null;
  }
  if (!plan.rearm) return null;
  console.error(`ℹ️  re-exec with ${plan.flag}: ${plan.reason}.`);
  const quiet = process.allowedNodeEnvironmentFlags.has('--disable-warning') ? ['--disable-warning=UNDICI-EHPA'] : [];
  const child = spawnSync(process.execPath, [plan.flag, ...quiet, SELF_PATH, ...args], {
    stdio: 'inherit',
    env: { ...process.env, [PROXY_REARM_GUARD]: '1' },
  });
  if (typeof child.status === 'number') return child.status;
  console.error(`⚠️  could not re-exec with ${plan.flag} (${child.error?.message ?? 'no exit status'}); continuing in-process — the request will bypass the proxy.`);
  return null;
}

export async function main(argv) {
  const opts = parseArgs(argv);
  if (opts.help) {
    console.log(USAGE);
    return EXIT_OK;
  }
  if (opts.selfTest) return selfTest();
  if (opts.unknown.length || opts.errors.length) {
    for (const e of opts.errors) console.error(`issue-create: ${e}`);
    if (opts.unknown.length) console.error(`issue-create: unrecognised argument ${opts.unknown.map((u) => `\`${u}\``).join(', ')}`);
    console.error(`\n${USAGE}`);
    return EXIT_USAGE;
  }
  const plan = planFrom(opts);
  if (!plan.ok) {
    for (const e of plan.errors) console.error(`✗ issue-create: ${e}`);
    console.error('  Nothing was sent.');
    return planRefusalExit(plan);
  }
  if (opts.dryRun) {
    console.log(dryRunText(plan));
    return EXIT_OK;
  }
  const rearmed = rearmThroughProxy(argv);
  if (rearmed !== null) return ledgerDelegated(rearmed);
  const result = await createIssue(plan);
  for (const line of result.lines) console.error(line);
  if (opts.json && result.number !== null) console.log(JSON.stringify({ number: result.number, html_url: result.url, author: result.author, repo: plan.repo, transport: result.transport ?? null, relay_run: result.relay?.run?.url ?? null }));
  return result.exitCode;
}

/** The class each exit is booked under in the round's write ledger (`round-open.mjs` `withWriteLedger`); a function, as imported exits are. */
export const ledgerExits = () => ({ [EXIT_USAGE]: 'refused', [EXIT_PREREQUISITE]: 'prerequisite', [EXIT_READ_BACK_MISMATCH]: 'read-back-mismatch', [EXIT_PLATFORM_REFUSAL]: 'platform-refusal', [EXIT_UNCONFIRMED]: 'unconfirmed', [EXIT_WRITE_PACE_REFUSED]: 'write-pace-refused' });

/** The ledger line for one command line: the target is `owner/name#new` — the number exists only once the card does. */
export function ledgerSpec(argv, env = process.env) {
  const opts = parseArgs(argv);
  const repo = opts.repo ? String(opts.repo).trim() : resolveSweepRepo(env).repo;
  return { tool: 'issue-create', argv, exits: ledgerExits(), dryRun: Boolean(opts.dryRun), target: `${repo}#new` };
}

if (isEntrypoint(import.meta.url)) {
  const argv = process.argv.slice(2);
  const code = await withWriteLedger(ledgerSpec(argv), () => main(argv));
  if (process.argv.includes('--self-test') && !selfTestReachedVerdict) {
    console.error(
      '\n✗ issue-create self-test: selfTest() returned without reaching its verdict, so no success line was\n' +
        'printed. Exiting 0 here would report a self-test that never finished as one that passed.\n',
    );
    process.exit(1);
  }
  process.exit(code);
}
