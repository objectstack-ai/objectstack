#!/usr/bin/env node
// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * first-touch-sweep — triage's five-disjunction sweep, as ONE command that runs the disjunctions exactly.
 *
 *   node scripts/pm/first-touch-sweep.mjs [--repo=OWNER/NAME] [--since=ISO] [--json]
 *   node scripts/pm/first-touch-sweep.mjs --self-test        # offline, no network at all
 *
 * ## Why this file exists
 *
 * `.claude/skills/pm-dispatch/references/triage-duties.md` defines the first-touch sweep as five disjunctions
 * (`TRIAGE_RULE_PATH`, quoted below and pinned by the self-test) and requires every enumeration to compare what it
 * returned with the platform's total. Typed by hand each fire, the sweep drifted: ① ran as "no labels at all" (so a
 * `finding` card with no `domain:*` never matched), ③ was skipped, and the results were cut at twelve. Open cards
 * with a `domain:*` and no state then waited hours for anyone to see them. A program cannot narrow a disjunction by
 * habit, so the sweep is this file.
 *
 * ## What it reads — REST only, every page
 *
 *   1. every OPEN issue of the board: `GET /repos/{repo}/issues?state=open&per_page=100&page=N`, page after page
 *      until a short page, pull requests kept apart (the endpoint lists both): the count and ①–⑤ take the issues,
 *      the asks row reads the pull requests. GraphQL is never used: sessions are refused it.
 *   2. the platform's own count: `GET /search/issues?q=repo:{repo} is:issue is:open`'s `total_count`. The walk's
 *      count must EQUAL it and the search must not say `incomplete_results`; anything else is `sweep INCOMPLETE`
 *      (exit 4) naming both numbers — ⛔ never a clean verdict on a partial walk. A walk that reaches its page
 *      ceiling with a full last page is INCOMPLETE too.
 *   3. for ⑤ only, each candidate's label events (`GET /repos/{repo}/issues/{n}/events`, every page); a card whose
 *      events cannot be read is UNJUDGED, which makes the run INCOMPLETE.
 *   4. on a board `docs/NORTH-STAR.md` governs, that file from this checkout: its area table is the area list.
 *
 * ## The five disjunctions — the rule text's, nothing narrower
 *
 * Excluded from every disjunction first: `tracking`, `status:parked`, every `pm:seat` post, `qa-run` and `eval-run`
 * records (`RUN_RECORD_LABELS`, the one list of run-record kinds in `check-half-states.mjs`).
 *
 *   ① bare — no `pm:*` label, no `needs-user-decision`, no `area:*` (other labels, `finding` among them, do not
 *      make a card "touched": ① is NOT "no labels");
 *   ② `pm:queue` with no `area:*` — on a multi-lane board only (`MULTI_LANE_REPOS`);
 *   ③ an `area:*` with no pm state (`PM_EXCLUSIVE_STATE_LABELS`, `needs-user-decision` included, plus `pm:epic`:
 *      an epic is never dispatched, so it owes no position — H13 counts it as a state for the same phrase);
 *   ④ `pm:queue` + `area:*` with no `priority:*`;
 *   ⑤ created inside the window (`--since`) and carrying `pm:queue` or a `priority:*` that was applied in the same
 *      minute the card was created — listed whoever applied it; the touch it is owed adds area and type, and a
 *      grade a person set stays (`references/filing-gate.md`: the hand-set grade).
 *
 * `area:*` is the routing reading: the label triage's first touch writes. A `domain:*` label is read by none of the
 * five — which files a change owns is derived from the paths it touches, never from a label — so a card carrying only
 * a `domain:*` is as unrouted as one carrying nothing.
 *
 * ②③④ take only cards whose `updated_at` is older than `SETTLE_MS` (~2 min): a card being labelled right now is
 * mid-write, not owed. ⑤ needs a window; without `--since` it is NOT RUN, the verdict is PARTIAL and the exit 4 —
 * ⛔ never clean, never 0.
 *
 * Report-only: ⛔ this file writes nothing. Each hit is a card triage owes a first touch this fire; the order of the
 * touches (newest first when the sweep clears, oldest first when it does not) is triage's, not this file's.
 * A ①–⑤ row card that has an assignee prints it (`assigned …`; the area-list row and the two backstops print none):
 * an assigned or claimed card is touched into `pm:dispatched`, ⛔ never `pm:queue`, and the line is where the touch sees that.
 * Every OWED row (①–⑤ and the area list) prints the field the touch's audit answers first (`owes If-never-done:`,
 * `OWED_FIELD_NOTE`): the existence test comes before any grade, so the question is on the line the seat reads. The
 * key is IMPORTED from `issue-create.filing-gate.mjs`, the one home of its vocabulary; the backstops print none.
 *
 * ## The area and type backstop — two more rows, daily, and NOT part of the verdict
 *
 * Every public card carries exactly one `area:*` and an issue type, set at filing or at triage's first touch. The
 * backstop is the daily read that catches the card neither reached (`AREA_BACKSTOP_PHRASE`, pinned like the
 * disjunctions): every open card of the same walk that carries no `area:*`, and every one whose issue type (the REST
 * row's `type`) is empty, with the sweep's own exclusions — plus `security` on the area row only (a security card owes
 * no area) and `pm:epic` on the type row only (an epic takes no type, `TYPE_EXEMPT_PHRASE`, yet still owes an area, so
 * `pm:epic` is ⛔ never an exclusion). It rides the walk already paid for, so it costs no request.
 * ⛔ It is a DAILY duty, not a first-touch debt: it is printed after the five rows and never enters the `owed` set,
 * the verdict or the exit code. A listed card that IS owed a first touch — bare (①), or queued with no `area:*` (②) —
 * is owed through that disjunction already; the two rows add no debt of their own, so old cards still missing a type
 * do not turn every fire's sweep into FOUND.
 *
 * ## The North Star area list — one more row, and IN the verdict
 *
 * `docs/NORTH-STAR.md` (`NORTH_STAR_PATH`) says every public card carries exactly one `area:*`
 * (`NORTH_STAR_AREA_RULE`), from the labels its *Product areas* table names. ①–④ and the area backstop ask only
 * whether a card has AN `area:*`, so a card filed with a retired label (`area:studio`) or with two areas passed every
 * row as touched, and triage's own first touch accepted it. This row lists every open card whose `area:*` set is
 * non-empty and is not exactly one of the table's labels. The labels are READ from that table on every run
 * (`northStarAreas`) — ⛔ never copied here — so a ninth area, or a renamed one, needs no edit to this file; a
 * table this file cannot read is PREREQUISITE NOT MET (exit 3), never a row that silently passes everything.
 *
 * It is a first-touch debt (triage-duties.md: the first touch re-checks the area and corrects it), so its cards join
 * the `owed` set and the verdict names how many of them it found; the exit code keeps its meaning (0 = a whole sweep).
 * It takes the sweep's exclusions, `security` (a security card carries no area at all) and the ~2 min settle (a
 * relabel is two writes, and the card carries both labels in between). A card with no `area:*` is not on it: that
 * card is ①/② and the area backstop's. Asked only on the boards this North Star governs (`NORTH_STAR_REPOS`): cloud
 * follows the same rule with its own areas (`NORTH_STAR_OTHER_REPOS_PHRASE`), which this table does not list.
 *
 * ## The asks row — a question to the maintainer written outside the decision box, and IN the verdict
 *
 * A card or topic body that asks the maintainer to confirm or choose, or an open pull request whose 维护者速读 does,
 * held nothing while its card carried no `needs-user-decision`: the execution card was dispatched and the pull
 * request merged before any ruling was written down. This row lists them at first touch (`ASK_RULE_PHRASE`, pinned
 * like the disjunctions). The phrases, the mention rule and what counts as a ruling on record are
 * `check-pr-ruling-ref.mjs`'s — its header is the authority, and `sweepAsks` is CALLED, ⛔ never re-spelled here.
 * A listed card prints the phrase it fired and the open execution cards under it (its sub-issues in this walk): the
 * touch moves the ask into the decision box and sets each of those `pm:blocked` with its `Blocked-by:` line. The
 * pull requests ride the walk already paid for (the listing returns them, and they were dropped); the one new read is
 * the thread of each card that asks, to see a ruling recorded as a comment. A thread that cannot be read leaves its
 * card listed and makes the run INCOMPLETE. The cards and pull requests join the `owed` set, and the verdict names
 * how many of them the row found.
 *
 * ## Exit codes — capture them BEFORE any pipe
 *
 *   0  the walk is complete and all five ran; the lines say what each disjunction found (zero or more)
 *   2  usage
 *   3  PREREQUISITE NOT MET — a read refused or unanswered, or the North Star area table unreadable
 *   4  not a whole sweep: INCOMPLETE — the walk's count is not the platform's, a page ceiling was hit, or a ⑤ card
 *      went unread — or PARTIAL — no `--since`, so ⑤ did not run
 *
 * ## Self-test
 *
 * `--self-test` drives the classifier, the walk, the count comparison and ⑤'s event read against fixtures, with the
 * floor and the handshake AGENTS.md § "Writing a `--self-test`" requires (copied, never imported).
 */

import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import process from 'node:process';
import { fileURLToPath } from 'node:url';

// The field every owed row prints (header): its key lives with its vocabulary, in the filing door's module.
import { IF_NEVER_DONE_KEY } from './issue-create.filing-gate.mjs';
import { isEntrypoint } from '../invoked-as.mjs';
import { DECISION_INBOX_LABEL, EXIT_PREREQUISITE_NOT_MET, PM_EXCLUSIVE_STATE_LABELS, PROXY_FLAG, proxyRearmPlan, resolveSweepRepo, RUN_RECORD_LABELS } from './check-half-states.mjs';
// The asks row (header): the phrase roster and the ruling-record reading live in ONE file, called from here.
import { ASK_ROW, sweepAsks } from './check-pr-ruling-ref.mjs';

const SELF_PATH = fileURLToPath(import.meta.url);
const REPO_ROOT = new URL('../../', import.meta.url);
const API = 'https://api.github.com';
const PROXY_REARM_GUARD = 'OS_FIRST_TOUCH_SWEEP_PROXY_REARMED';

export const EXIT_OK = 0;
export const EXIT_USAGE = 2;
export const EXIT_PREREQUISITE = EXIT_PREREQUISITE_NOT_MET;
export const EXIT_INCOMPLETE = 4;

/** Where the five disjunctions are written, and the phrases this file is built from (the self-test pins each). */
export const TRIAGE_RULE_PATH = '.claude/skills/pm-dispatch/references/triage-duties.md';
export const TRIAGE_RULE_PHRASES = Object.freeze([
  '①全裸(无 `pm:*`/`needs-user-decision`/`area:*`)',
  '② `pm:queue` 无 `area:*`(仅多车道仓)',
  '③ `area:*` 无 pm-state',
  '④ `pm:queue`+`area:*` 无 `priority:*`',
  '②③④ 只取 `updated_at` 早于 ~2min',
  '排除 `tracking`、`status:parked`、全部 `pm:seat` 贴、`qa-run` 与 `eval-run` 记录',
  '析取 ⑤:窗内新建且 `pm:queue`/`priority:*` 与建卡同分钟',
  '不等 ⇒ 报 `sweep INCOMPLETE`',
]);

/** The asks row's sentence in the same rule file (the self-test pins it). */
export const ASK_RULE_PHRASE = '请裁行(sweep 的 asks 行)';

/** The daily backstop's sentence in the same rule file (the self-test pins it), and how many cards a row prints. */
export const AREA_BACKSTOP_PHRASE = '日对账扫缺 `area:*` 或 type 的公开卡';
export const AREA_BACKSTOP_LIST_CAP = 30;

/** The rule line that excuses an epic or a tracking card from a type (the self-test pins it), and the epic label. */
export const TYPE_EXEMPT_PHRASE = '`pm:epic`/`tracking` 卡不带';
export const EPIC_LABEL = 'pm:epic';

/** The multi-lane boards (`cross-repo-coordination.md`: 「多车道仓 `objectstack`」); ② runs on these alone. */
export const MULTI_LANE_REPOS = Object.freeze(['objectstack-ai/objectstack']);
export const MULTI_LANE_RULE_PATH = '.claude/skills/pm-dispatch/references/cross-repo-coordination.md';
export const MULTI_LANE_RULE = '多车道仓 `objectstack`';

/**
 * The North Star's area table: where the labels live, the sentence that makes them the only ones (the self-test pins
 * both), the boards it governs, and the sentence that leaves cloud's areas to cloud. The labels themselves are read.
 */
export const NORTH_STAR_PATH = 'docs/NORTH-STAR.md';
export const NORTH_STAR_AREA_RULE = 'every public card carries exactly one `area:*` label';
export const NORTH_STAR_TABLE_HEADER = '| Area |';
export const NORTH_STAR_REPOS = Object.freeze(['objectstack-ai/objectstack']);
export const NORTH_STAR_OTHER_REPOS_PHRASE = 'The cloud repository follows these rules with its own areas';
export const AREA_LIST_ROW = 'an area:* set that is not exactly one of the North Star areas';

export const EXCLUDED_LABELS = Object.freeze(['tracking', 'status:parked', 'pm:seat', ...RUN_RECORD_LABELS]);
export const SETTLE_MS = 2 * 60 * 1000;
export const PAGE_SIZE = 100;
export const PAGE_CEILING = 60;
export const EVENT_PAGE_CEILING = 10;

export const DISJUNCTIONS = Object.freeze({
  1: 'bare — no pm:*, no needs-user-decision, no area:*',
  2: 'pm:queue with no area:* (multi-lane board)',
  3: 'area:* with no pm state',
  4: 'pm:queue + area:* with no priority:*',
  5: 'created in the window with pm:queue / priority:* applied in the creation minute (the touch adds area and type; a grade a person set stays)',
});

// ---------------------------------------------------------------------------
// The pure core
// ---------------------------------------------------------------------------

const lower = (s) => String(s).toLowerCase();
export const labelsOf = (issue) => (Array.isArray(issue?.labels) ? issue.labels : []).map((l) => (typeof l === 'string' ? l : l?.name)).filter(Boolean).map(lower);

/**
 * Which of ①–④ one OPEN issue answers (⑤ needs its events and is `fifthCandidate` + `sameMinuteLabelled`). Pure.
 * Labels compare case-insensitively, as GitHub matches them. Returns the disjunction numbers, ascending.
 */
export function classify(issue, { repo, nowMs }) {
  const labels = labelsOf(issue);
  if (labels.some((l) => EXCLUDED_LABELS.includes(l))) return [];
  const has = (l) => labels.includes(lower(l));
  const anyPm = labels.some((l) => l.startsWith('pm:'));
  const area = labels.some((l) => l.startsWith('area:'));
  const priority = labels.some((l) => l.startsWith('priority:'));
  // ③'s state: a dispatch position, or `pm:epic` — a parent card is never dispatched, and H13 reads the same phrase
  // with `pm:epic` counted. ⛔ ③ only: the type row and the area row keep their own epic readings.
  const state = PM_EXCLUSIVE_STATE_LABELS.some(has) || has(EPIC_LABEL);
  const settled = Date.parse(issue?.updated_at ?? '') < nowMs - SETTLE_MS;
  const hits = [];
  if (!anyPm && !has(DECISION_INBOX_LABEL) && !area) hits.push(1);
  if (settled && MULTI_LANE_REPOS.includes(lower(repo)) && has('pm:queue') && !area) hits.push(2);
  if (settled && area && !state) hits.push(3);
  if (settled && has('pm:queue') && area && !priority) hits.push(4);
  return hits;
}

/**
 * The area backstop: an open card that carries no `area:*`. The sweep's exclusions apply, and a `security` card owes
 * none — it is graded in the private channel and carries no area by rule. Pure.
 */
export function lacksArea(issue) {
  const labels = labelsOf(issue);
  if (labels.some((l) => EXCLUDED_LABELS.includes(l) || l === 'security')) return false;
  return !labels.some((l) => l.startsWith('area:'));
}

/**
 * The `area:*` labels of the North Star's *Product areas* table, in table order: the table opens at the line that
 * starts `NORTH_STAR_TABLE_HEADER` and ends at the first line that is not a table row; a row whose first cell opens
 * with a backticked `area:*` names one, and a row without one (Security carries no label) names none. Pure.
 * Answers `{ ok: true, areas }` or `{ ok: false, error }` — no table, no labelled row, or a label named twice.
 */
export function northStarAreas(text) {
  const lines = String(text ?? '').split('\n');
  const start = lines.findIndex((l) => l.startsWith(NORTH_STAR_TABLE_HEADER));
  if (start < 0) return { ok: false, error: `${NORTH_STAR_PATH} has no line starting \`${NORTH_STAR_TABLE_HEADER}\` (the Product areas table)` };
  const areas = [];
  for (const line of lines.slice(start + 1)) {
    if (!line.startsWith('|')) break;
    const m = /^\|\s*`(area:[^`\s]+)`/i.exec(line);
    if (!m) continue;
    const name = lower(m[1]);
    if (areas.includes(name)) return { ok: false, error: `${NORTH_STAR_PATH}'s area table names \`${name}\` twice` };
    areas.push(name);
  }
  if (!areas.length) return { ok: false, error: `${NORTH_STAR_PATH}'s area table names no \`area:*\` label` };
  return { ok: true, areas: Object.freeze(areas) };
}

/** An open card's `area:*` labels, lower-cased, in the order the row carries them. Pure. */
export const areasOf = (issue) => labelsOf(issue).filter((l) => l.startsWith('area:'));

/**
 * The area-list row: a settled open card whose `area:*` set is non-empty and is not exactly one of `areas` — a
 * retired label, two areas, or both. The sweep's exclusions apply, and a `security` card carries no area by rule.
 * A card with no `area:*` is not this row's (①/② and the area backstop list it). Pure.
 */
export function offListArea(issue, { areas, nowMs }) {
  const labels = labelsOf(issue);
  if (labels.some((l) => EXCLUDED_LABELS.includes(l) || l === 'security')) return false;
  if (!(Date.parse(issue?.updated_at ?? '') < nowMs - SETTLE_MS)) return false;
  const own = areasOf(issue);
  if (own.length === 0) return false;
  return !(own.length === 1 && areas.includes(own[0]));
}

/** The issue type's name as the REST row carries it (`type.name`; a bare string is read the same), or `null`. Pure. */
export function issueTypeOf(issue) {
  const t = issue?.type;
  const name = typeof t === 'string' ? t : t?.name;
  return typeof name === 'string' && name.trim() ? name.trim() : null;
}

/**
 * The type backstop: an open card with no issue type. The sweep's exclusions apply, and an epic card takes none
 * (`TYPE_EXEMPT_PHRASE`; `tracking` is already an exclusion) — on this row only: the area row still lists an epic
 * with no `area:*`. Pure.
 */
export function lacksType(issue) {
  const labels = labelsOf(issue);
  if (labels.some((l) => EXCLUDED_LABELS.includes(l) || l === EPIC_LABEL)) return false;
  return issueTypeOf(issue) === null;
}

/** ⑤'s first half: created at or after the window's start, not excluded, carrying `pm:queue` or a `priority:*`. Pure. */
export function fifthCandidate(issue, { sinceMs }) {
  if (!Number.isFinite(sinceMs)) return false;
  const labels = labelsOf(issue);
  if (labels.some((l) => EXCLUDED_LABELS.includes(l))) return false;
  if (!(Date.parse(issue?.created_at ?? '') >= sinceMs)) return false;
  return labels.includes('pm:queue') || labels.some((l) => l.startsWith('priority:'));
}

/** How long after `created_at` a label still counts as applied at filing (seconds). */
export const FILING_WINDOW_S = 60;

/** ⑤'s second half: a `labeled` event of `pm:queue` or a `priority:*` landing 0..FILING_WINDOW_S seconds after the card was created — an interval, not equal minute strings, so a card filed at hh:mm:59 and labelled at hh:(mm+1):00 still counts. Pure. */
export function sameMinuteLabelled(issue, events) {
  const createdMs = Date.parse(issue?.created_at ?? '');
  if (!Number.isFinite(createdMs)) return false;
  return (Array.isArray(events) ? events : []).some((e) => {
    if (e?.event !== 'labeled') return false;
    const name = lower(e?.label?.name ?? '');
    if (!(name === 'pm:queue' || name.startsWith('priority:'))) return false;
    const dt = (Date.parse(e?.created_at ?? '') - createdMs) / 1000;
    return Number.isFinite(dt) && dt >= 0 && dt <= FILING_WINDOW_S;
  });
}

/** The verdict line, from the counts. Pure. */
export function verdictLine({ complete, why = [], hits, fifthRun, offListRun = false, offList = [], asks = null }) {
  if (!complete) return `sweep INCOMPLETE — ${why.join('; ')}. ⛔ Not a clean sweep: re-run when the reads answer.`;
  const n = hits.size;
  const k = offList.length;
  const a = (asks?.cards?.length ?? 0) + (asks?.pulls?.length ?? 0);
  const parts = [k ? `${k} of them off the North Star area list` : null, a ? `${a} of them asking the maintainer outside the decision box` : null].filter(Boolean);
  const ofThem = parts.length ? ` — ${parts.join(', ')}` : '';
  if (!fifthRun) return `sweep PARTIAL — ⑤ NOT RUN: no --since window; ①–④${offListRun ? ' and the area list' : ''} found ${n} card(s) owed a first touch${ofThem}. ⛔ Not a clean sweep: re-run with --since=ISO.`;
  return n === 0 ? 'sweep CLEAN — no card owed a first touch' : `sweep FOUND ${n} card(s) owed a first touch${ofThem}`;
}

/** The exit a patrol reads: 0 only for a complete walk on which all five ran. Pure. */
export function sweepExit({ complete, fifthRun }) {
  return complete && fifthRun ? EXIT_OK : EXIT_INCOMPLETE;
}

// ---------------------------------------------------------------------------
// The walk — `get` is injected so the self-test drives every branch
// ---------------------------------------------------------------------------

/** The North Star as this checkout carries it; `sweep` takes another reader so the self-test drives each answer. */
export const readNorthStarFile = () => readFileSync(new URL(NORTH_STAR_PATH, REPO_ROOT), 'utf8');

/**
 * The sweep. `get(path)` answers `{ status, json }`. Returns the report object; never throws on a platform answer.
 */
export async function sweep({ repo, nowMs, sinceMs = NaN, get, readNorthStar = readNorthStarFile }) {
  const why = [];
  const offListRun = NORTH_STAR_REPOS.includes(lower(repo));
  let areas = null;
  if (offListRun) {
    let text;
    try {
      text = readNorthStar();
    } catch (e) {
      return { prerequisite: `${NORTH_STAR_PATH} could not be read (${e?.message ?? 'read threw'}), so the area list is unknown` };
    }
    const parsed = northStarAreas(text);
    if (!parsed.ok) return { prerequisite: `${parsed.error}, so the area list is unknown` };
    areas = parsed.areas;
  }
  const issues = [];
  const pulls = [];
  let pages = 0;
  let exhausted = false;
  for (let page = 1; page <= PAGE_CEILING; page++) {
    const r = await get(`/repos/${repo}/issues?state=open&per_page=${PAGE_SIZE}&page=${page}`);
    pages += 1;
    if (r.status !== 200 || !Array.isArray(r.json)) return { prerequisite: `GET /repos/${repo}/issues page ${page} answered HTTP ${r.status}` };
    for (const row of r.json) (row?.pull_request ? pulls : issues).push(row);
    if (r.json.length < PAGE_SIZE) {
      exhausted = true;
      break;
    }
  }
  if (!exhausted) why.push(`the walk hit its ceiling of ${PAGE_CEILING} pages with a full last page`);

  const q = encodeURIComponent(`repo:${repo} is:issue is:open`);
  const total = await get(`/search/issues?q=${q}&per_page=1`);
  if (total.status !== 200 || typeof total.json?.total_count !== 'number') return { prerequisite: `GET /search/issues answered HTTP ${total.status}` };
  const totalCount = total.json.total_count;
  if (total.json.incomplete_results === true) why.push('the search answered incomplete_results');
  if (totalCount !== issues.length) why.push(`the walk returned ${issues.length} open issue(s) and the platform counts ${totalCount}`);

  const found = { 1: [], 2: [], 3: [], 4: [], 5: [] };
  for (const issue of issues) for (const d of classify(issue, { repo, nowMs })) found[d].push(issue);

  const fifthRun = Number.isFinite(sinceMs);
  const unjudged = [];
  if (fifthRun) {
    for (const issue of issues.filter((i) => fifthCandidate(i, { sinceMs }))) {
      const events = [];
      let read = true;
      let done = false;
      for (let page = 1; page <= EVENT_PAGE_CEILING; page++) {
        const r = await get(`/repos/${repo}/issues/${issue.number}/events?per_page=${PAGE_SIZE}&page=${page}`);
        if (r.status !== 200 || !Array.isArray(r.json)) {
          read = false;
          break;
        }
        events.push(...r.json);
        if (r.json.length < PAGE_SIZE) {
          done = true;
          break;
        }
      }
      if (!read || !done) unjudged.push(issue.number);
      else if (sameMinuteLabelled(issue, events)) found[5].push(issue);
    }
    if (unjudged.length) why.push(`⑤ could not read the label events of ${unjudged.map((n) => `#${n}`).join(', ')}`);
  }

  const offList = offListRun ? issues.filter((i) => offListArea(i, { areas, nowMs })) : [];
  // The asks row (header): over the rows of this walk, one thread read per card that asks outside the box.
  const asks = await sweepAsks({ issues, pulls, repo, excluded: EXCLUDED_LABELS, get });
  if (asks.unread.length) why.push(`the asks row could not read the thread of ${asks.unread.map((n) => `#${n}`).join(', ')}`);
  const hits = new Set([...Object.values(found).flat(), ...offList, ...asks.cards.map((c) => c.issue), ...asks.pulls.map((p) => p.pull)].map((i) => i.number));
  const noArea = issues.filter(lacksArea);
  const noType = issues.filter(lacksType);
  return { repo, nowMs, sinceMs, pages, enumerated: issues.length, totalCount, complete: why.length === 0, why, found, fifthRun, hits, unjudged, noArea, noType, offListRun, areas, offList, asks };
}

/**
 * A ①–⑤ row card's assignees, printed so the touch sees them: an assigned or claimed card is touched into
 * `pm:dispatched`, ⛔ never `pm:queue` (triage-duties.md; label-write refuses a parked state beside an assignee). Pure.
 */
export const assignedNote = (issue) => {
  const logins = (Array.isArray(issue?.assignees) ? issue.assignees : []).map((a) => (typeof a === 'string' ? a : a?.login)).filter(Boolean);
  return logins.length ? ` · assigned ${logins.join(', ')}` : '';
};

/** The field every owed row prints: the first question the touch's audit answers (triage-duties.md, the first-touch order). */
export const OWED_FIELD_NOTE = ` · owes ${IF_NEVER_DONE_KEY}:`;

export function renderText(r) {
  const at = (ms) => new Date(ms).toISOString().slice(0, 16) + 'Z';
  const lines = [`first-touch-sweep — ${r.repo} · now ${at(r.nowMs)} · window ${r.fifthRun ? `since ${at(r.sinceMs)}` : 'none (⑤ not run)'}`];
  lines.push(`enumerated ${r.enumerated} open issue(s) over ${r.pages} page(s) · the platform counts ${r.totalCount}`);
  const marks = { 1: '①', 2: '②', 3: '③', 4: '④', 5: '⑤' };
  for (const d of [1, 2, 3, 4, 5]) {
    if (d === 5 && !r.fifthRun) {
      lines.push(`${marks[d]} ${DISJUNCTIONS[d]}: NOT RUN — pass --since=ISO (the window anchor)`);
      continue;
    }
    if (d === 2 && !MULTI_LANE_REPOS.includes(lower(r.repo))) {
      lines.push(`${marks[d]} ${DISJUNCTIONS[d]}: not asked — ${r.repo} is not a multi-lane board`);
      continue;
    }
    const cards = [...r.found[d]].sort((a, b) => a.number - b.number);
    lines.push(`${marks[d]} ${DISJUNCTIONS[d]}: ${cards.length}`);
    for (const c of cards) lines.push(`    #${c.number} · updated ${String(c.updated_at ?? '').slice(0, 16)}Z${assignedNote(c)}${OWED_FIELD_NOTE} · ${String(c.title ?? '').slice(0, 100)}`);
  }
  if (!r.offListRun) lines.push(`area list — ${AREA_LIST_ROW}: not asked — ${r.repo}'s areas are not ${NORTH_STAR_PATH}'s`);
  else {
    const cards = [...r.offList].sort((a, b) => a.number - b.number);
    lines.push(`area list (${NORTH_STAR_PATH}: ${r.areas.length} areas) — ${AREA_LIST_ROW}: ${cards.length}`);
    for (const c of cards) lines.push(`    #${c.number} · ${areasOf(c).join(', ')}${OWED_FIELD_NOTE} · ${String(c.title ?? '').slice(0, 100)}`);
  }
  const asked = r.asks ?? { cards: [], pulls: [] };
  lines.push(`asks — ${ASK_ROW}: ${asked.cards.length + asked.pulls.length}`);
  const stateOf = (c) => labelsOf(c).filter((l) => l.startsWith('pm:')).join(', ') || 'no pm state';
  for (const c of [...asked.cards].sort((x, y) => x.issue.number - y.issue.number)) {
    const under = c.children.length ? ` · execution cards under it → pm:blocked + Blocked-by: #${c.issue.number}: ${c.children.map((x) => `#${x.number} (${stateOf(x)}${assignedNote(x)})`).join(', ')}` : '';
    lines.push(`    #${c.issue.number} · asks 「${c.phrases[0].quote}」 (${c.phrases.map((x) => x.id).join(', ')})${under} · ${String(c.issue.title ?? '').slice(0, 100)}`);
  }
  for (const p of [...asked.pulls].sort((x, y) => x.pull.number - y.pull.number)) {
    lines.push(`    PR #${p.pull.number} · its 速读 asks 「${p.line}」 with no Ruling-ref: line · names ${p.cards.length ? p.cards.map((c) => `#${c.number} (${c.how})`).join(', ') : 'no card'}`);
  }
  const backstop = (what, rows) => {
    const bare = (rows ?? []).map((i) => i.number).sort((a, b) => a - b);
    const listed = bare.length > AREA_BACKSTOP_LIST_CAP ? `the first ${AREA_BACKSTOP_LIST_CAP} of them (--json lists all)` : 'all of them';
    return `${what} backstop (daily, not part of the verdict) — open cards with no ${what}: ${bare.length}${bare.length ? ` · ${listed}: ${bare.slice(0, AREA_BACKSTOP_LIST_CAP).map((n) => `#${n}`).join(' ')}` : ''}`;
  };
  lines.push(backstop('area:*', r.noArea), backstop('issue type', r.noType));
  lines.push(verdictLine(r));
  return lines.join('\n');
}

export function renderJson(r) {
  const ids = (d) => r.found[d].map((i) => i.number).sort((a, b) => a - b);
  return {
    repo: r.repo,
    complete: r.complete,
    incomplete_reasons: r.why,
    enumerated: r.enumerated,
    total_count: r.totalCount,
    fifth_run: r.fifthRun,
    disjunctions: { 1: ids(1), 2: ids(2), 3: ids(3), 4: ids(4), 5: ids(5) },
    owed: [...r.hits].sort((a, b) => a - b),
    no_area: (r.noArea ?? []).map((i) => i.number).sort((a, b) => a - b),
    no_type: (r.noType ?? []).map((i) => i.number).sort((a, b) => a - b),
    north_star_areas: r.offListRun ? [...r.areas] : null,
    off_list_area: (r.offList ?? []).map((i) => i.number).sort((a, b) => a - b),
    asks_outside_box: {
      cards: (r.asks?.cards ?? []).map((c) => ({ number: c.issue.number, phrases: c.phrases.map((x) => x.id), execution_cards: c.children.map((x) => x.number) })),
      pulls: (r.asks?.pulls ?? []).map((p) => ({ number: p.pull.number, cards: p.cards.map((c) => c.number) })),
    },
    verdict: verdictLine(r),
  };
}

// ---------------------------------------------------------------------------
// CLI
// ---------------------------------------------------------------------------

export const KNOWN_FLAGS = Object.freeze(['--json', '--self-test', '--help', '-h']);
export const KNOWN_OPTIONS = Object.freeze(['repo', 'since', 'now']);

export function parseOptions(argv, { env = {}, nowMs = Date.now() } = {}) {
  const opts = { json: false, help: false, repo: null, sinceMs: NaN, nowMs };
  for (const arg of argv ?? []) {
    if (arg === '--json') opts.json = true;
    else if (arg === '--help' || arg === '-h') opts.help = true;
    else {
      const m = /^--([a-z]+)=(.*)$/.exec(arg);
      if (!m || !KNOWN_OPTIONS.includes(m[1])) return { ok: false, error: `\`${arg}\` is not an argument this tool takes. Flags: ${KNOWN_FLAGS.join(' ')}; options: ${KNOWN_OPTIONS.map((o) => `--${o}=…`).join(' ')}.` };
      if (m[1] === 'repo') opts.repo = m[2];
      if (m[1] === 'since' || m[1] === 'now') {
        const ms = Date.parse(m[2]);
        if (!Number.isFinite(ms)) return { ok: false, error: `--${m[1]} must be an ISO time, got \`${m[2]}\`` };
        opts[m[1] === 'since' ? 'sinceMs' : 'nowMs'] = ms;
      }
    }
  }
  if (!opts.repo) opts.repo = resolveSweepRepo(env).repo;
  if (!/^[\w.-]+\/[\w.-]+$/.test(opts.repo)) return { ok: false, error: `--repo must be owner/name, got \`${opts.repo}\`` };
  if (Number.isFinite(opts.sinceMs) && opts.sinceMs > opts.nowMs) return { ok: false, error: '--since is later than now' };
  return { ok: true, options: opts };
}

const USAGE = [
  'first-touch-sweep — triage\'s five disjunctions, run exactly, every page, the count checked against the platform.',
  '',
  '  node scripts/pm/first-touch-sweep.mjs [--repo=OWNER/NAME] [--since=ISO] [--now=ISO] [--json]',
  '  node scripts/pm/first-touch-sweep.mjs --self-test',
  '',
  '  --since is the window anchor (the seat post\'s last round record); without it ⑤ is NOT RUN: PARTIAL, exit 4.',
  '  Exits: 0 complete, all five run · 2 usage · 3 prerequisite (a read refused) · 4 INCOMPLETE or PARTIAL. Report-only.',
].join('\n');

function liveGet(token) {
  return async (path) => {
    try {
      const res = await fetch(`${API}${path}`, {
        headers: { accept: 'application/vnd.github+json', 'x-github-api-version': '2022-11-28', ...(token ? { authorization: `Bearer ${token}` } : {}) },
      });
      let json = null;
      try {
        json = await res.json();
      } catch {
        json = null;
      }
      return { status: res.status, json };
    } catch (e) {
      return { status: 0, json: null, detail: e?.message ?? 'fetch threw' };
    }
  };
}

export async function main(argv, deps = {}) {
  const env = deps.env ?? process.env;
  const parsed = parseOptions(argv, { env, nowMs: deps.nowMs ?? Date.now() });
  if (!parsed.ok) {
    console.error(`first-touch-sweep: ${parsed.error}`);
    console.error(USAGE);
    return EXIT_USAGE;
  }
  const o = parsed.options;
  if (o.help) {
    console.log(USAGE);
    return EXIT_OK;
  }
  const get = deps.get ?? liveGet(env.GITHUB_TOKEN ?? env.GH_TOKEN ?? '');
  const r = await sweep({ repo: o.repo, nowMs: o.nowMs, sinceMs: o.sinceMs, get });
  if (r.prerequisite) {
    console.error(`first-touch-sweep: PREREQUISITE NOT MET — ${r.prerequisite}. ⛔ No verdict: nothing was swept.`);
    return EXIT_PREREQUISITE;
  }
  console.log(o.json ? JSON.stringify(renderJson(r), null, 2) : renderText(r));
  return sweepExit(r);
}

function rearmThroughProxy(args) {
  const plan = proxyRearmPlan({ env: process.env, execArgv: process.execArgv, flagSupported: process.allowedNodeEnvironmentFlags.has(PROXY_FLAG), guard: PROXY_REARM_GUARD });
  if (plan.hint) {
    console.error(`ℹ️  ${plan.reason}. A refusal below may be about the route, not this container.`);
    return null;
  }
  if (!plan.rearm) return null;
  const quiet = process.allowedNodeEnvironmentFlags.has('--disable-warning') ? ['--disable-warning=UNDICI-EHPA'] : [];
  const child = spawnSync(process.execPath, [plan.flag, ...quiet, SELF_PATH, ...args], { stdio: 'inherit', env: { ...process.env, [PROXY_REARM_GUARD]: '1' } });
  if (typeof child.status === 'number') return child.status;
  console.error(`⚠️  could not re-exec with ${plan.flag} (${child.error?.message ?? 'no exit status'}); continuing in-process — every request will bypass the proxy.`);
  return null;
}

// ---------------------------------------------------------------------------
// Self-test — floor (battery names pinned) + handshake, copied from the landed shape
// ---------------------------------------------------------------------------

const SELF_TEST_BATTERIES = Object.freeze({
  'the rule text: every phrase this file is built from is in the file that writes it': 3,
  // 20 → 22: ③ counts `pm:epic` as a state (H13's reading of the same phrase), with its stateless control.
  'the classifier: ①–④ exactly as written — ① is not "no labels", ③ is asked, exclusions first, ②③④ settle': 22,
  'the fifth: created in the window, pm:queue or priority:* applied in the creation minute, whoever applied it — the touch it is owed adds area and type and keeps a grade a person set': 8,
  // 10 → 12: a row card's assignees are printed, and an unassigned card's line carries none.
  // 12 → 14: every owed row prints the field the touch answers first (`If-never-done:`), and the backstops print none.
  'the walk: every page, pull requests dropped, the count checked — INCOMPLETE on any gap, never clean': 14,
  'the CLI: what a typo must never mean, and the exits a patrol reads': 9,
  'the area and type backstop: an open card with no area:* or no issue type is listed daily, and never moves the first-touch verdict': 17,
  'the North Star area list: the labels are read from its table, and a retired or a second area:* is owed a first touch in the verdict': 16,
  'the asks row: a question to the maintainer outside the decision box is owed a first touch, with its execution cards and its pull request': 10,
});
const SELF_TEST_BATTERY_FLOOR = 8;
const UNATTRIBUTED_BATTERY = '(unattributed)';
const batteryCases = new Map();
let openBattery = null;
const battery = (name) => {
  openBattery = name;
};
let selfTestReachedVerdict = false;

export async function selfTest() {
  const cases = [];
  const t = (name, actual, expected = true) => {
    const key = openBattery ?? UNATTRIBUTED_BATTERY;
    batteryCases.set(key, (batteryCases.get(key) ?? 0) + 1);
    const ok = JSON.stringify(actual) === JSON.stringify(expected);
    cases.push({ name, ok, detail: ok ? '' : `got ${JSON.stringify(actual)}, want ${JSON.stringify(expected)}` });
  };
  const REPO = 'objectstack-ai/objectstack';
  const NOW = Date.parse('2026-11-14T22:00:00Z');
  const OLD = '2026-11-14T18:00:00Z';
  const FRESH = '2026-11-14T21:59:30Z';
  const card = (number, labels, extra = {}) => ({ number, title: `card ${number}`, labels: labels.map((name) => ({ name })), created_at: OLD, updated_at: OLD, ...extra });
  const c = (labels, extra) => classify(card(1, labels, extra), { repo: REPO, nowMs: NOW });

  battery('the rule text: every phrase this file is built from is in the file that writes it');
  {
    const rule = readFileSync(new URL(TRIAGE_RULE_PATH, REPO_ROOT), 'utf8');
    const missing = TRIAGE_RULE_PHRASES.filter((p) => !rule.includes(p));
    t('every disjunction phrase is a substring of triage-duties.md (a reworded rule reds here)', missing, []);
    t('…and the rule names this script, so the patrol reaches it', rule.includes('scripts/pm/first-touch-sweep.mjs'));
    t('the multi-lane board list is the rule\'s own', readFileSync(new URL(MULTI_LANE_RULE_PATH, REPO_ROOT), 'utf8').includes(MULTI_LANE_RULE));
  }

  battery('the classifier: ①–④ exactly as written — ① is not "no labels", ③ is asked, exclusions first, ②③④ settle');
  t('① a card with no labels', c([]), [1]);
  t('⭐ ① a `finding` card with no area is bare too — ① is NOT "no labels"', c(['finding', 'enhancement']), [1]);
  t('① any pm:* label is a touch', c(['pm:retriage']), []);
  t('① needs-user-decision is a touch', c(['needs-user-decision']), []);
  t('① an area:* is a touch', c(['area:fleet', 'pm:queue', 'priority:p2']), []);
  t('⭐ ① a domain:* alone is NOT a touch any more — ownership is read from paths, never from a label', c(['domain:skills']), [1]);
  t('② pm:queue with no area on the multi-lane board', c(['pm:queue', 'priority:p2']), [2]);
  t('⭐ …a domain:* does not stand in for the missing area', c(['domain:skills', 'pm:queue', 'priority:p2']), [2]);
  t('…not asked on a single-lane board', classify(card(1, ['pm:queue', 'priority:p2']), { repo: 'objectstack-ai/hotcrm', nowMs: NOW }), []);
  t('⭐ ③ an area with no state — the stateless strip', c(['area:fleet', 'priority:p1']), [3]);
  t('③ needs-user-decision IS a state', c(['area:fleet', 'needs-user-decision']), []);
  t('③ pm:awaiting-maintainer IS a state', c(['area:fleet', 'pm:awaiting-maintainer']), []);
  t('⭐ ③ pm:epic IS a state — an `area:*` epic with a grade and no position draws no ③ row, as H13 reads it', c(['area:fleet', 'pm:epic', 'priority:p1']), []);
  t('③ control: the same `area:*` card with no state at all still draws its ③ row', c(['area:fleet', 'priority:p1']), [3]);
  t('④ queued, routed, ungraded', c(['area:data', 'pm:queue']), [4]);
  t('a routed, graded, queued card is owed nothing', c(['area:data', 'pm:queue', 'priority:p3']), []);
  t('②③④ wait ~2 min after the last update: a card mid-write is not owed', [c(['area:fleet'], { updated_at: FRESH }), c(['pm:queue'], { updated_at: FRESH })], [[], []]);
  t('…while ① is asked at once', c([], { updated_at: FRESH }), [1]);
  t('exclusions come first: tracking, status:parked, pm:seat, qa-run, eval-run', ['tracking', 'status:parked', 'pm:seat', 'qa-run', 'eval-run'].map((x) => c([x]).length), [0, 0, 0, 0, 0]);
  t('⭐ an `eval-run` record as scenario-eval files it — that label alone — owes no first touch, no area and no type', [c(['eval-run']), lacksArea(card(1, ['eval-run'])), lacksType(card(1, ['eval-run']))], [[], false, false]);
  t('labels compare case-insensitively', c(['Area:Fleet', 'PM:Queue']), [4]);
  t('the issue type routes nothing: a typed card with no area is still bare', c(['finding'], { type: { name: 'Bug' } }), [1]);

  battery('the fifth: created in the window, pm:queue or priority:* applied in the creation minute, whoever applied it — the touch it is owed adds area and type and keeps a grade a person set');
  {
    const SINCE = Date.parse('2026-11-14T20:00:00Z');
    const born = card(9, ['pm:queue', 'area:ux', 'priority:p2'], { created_at: '2026-11-14T21:10:07Z' });
    t('a card created in the window carrying pm:queue is a candidate', fifthCandidate(born, { sinceMs: SINCE }));
    t('…one created before the window is not', fifthCandidate({ ...born, created_at: '2026-11-14T19:00:00Z' }, { sinceMs: SINCE }), false);
    t('…no window, no candidate', fifthCandidate(born, { sinceMs: NaN }), false);
    t('…an excluded card is not', fifthCandidate(card(9, ['pm:queue', 'pm:seat'], { created_at: born.created_at }), { sinceMs: SINCE }), false);
    t('⭐ pm:queue applied in the creation minute is ⑤, whoever applied it', sameMinuteLabelled(born, [{ event: 'labeled', label: { name: 'pm:queue' }, created_at: '2026-11-14T21:10:59Z', actor: { login: 'objectstack-fleet[bot]' } }]));
    t('⭐ …a person\'s hand in the creation minute is ⑤ as well: the card is listed for area and type, and the sweep says the grade stays', [sameMinuteLabelled(born, [{ event: 'labeled', label: { name: 'priority:p2' }, created_at: '2026-11-14T21:10:30Z', actor: { login: 'os-warren', type: 'User' }, performed_via_github_app: null }]), DISJUNCTIONS[5].includes('a grade a person set stays')], [true, true]);
    t('…a priority applied minutes later is a touch, not ⑤', sameMinuteLabelled(born, [{ event: 'labeled', label: { name: 'priority:p2' }, created_at: '2026-11-14T21:13:00Z' }]), false);
    t('⭐ created hh:mm:59, labelled hh:(mm+1):00 is ⑤ (the minute rolled over, the filing did not)', sameMinuteLabelled({ created_at: '2026-12-11T16:39:59Z' }, [{ event: 'labeled', label: { name: 'pm:queue' }, created_at: '2026-12-11T16:40:00Z' }]));
    t('…the same across an hour boundary, with a priority:*', sameMinuteLabelled({ created_at: '2026-12-11T17:59:59Z' }, [{ event: 'labeled', label: { name: 'priority:p2' }, created_at: '2026-12-11T18:00:00Z' }]));
    t('…a label stamped before created_at does not count', sameMinuteLabelled(born, [{ event: 'labeled', label: { name: 'pm:queue' }, created_at: '2026-11-14T21:10:06Z' }]), false);
    t('…the window is closed at 60 s and shut at 61 s', [sameMinuteLabelled(born, [{ event: 'labeled', label: { name: 'pm:queue' }, created_at: '2026-11-14T21:11:07Z' }]), sameMinuteLabelled(born, [{ event: 'labeled', label: { name: 'pm:queue' }, created_at: '2026-11-14T21:11:08Z' }])], [true, false]);
    t('…an unparseable created_at is never ⑤', sameMinuteLabelled({ created_at: 'x' }, [{ event: 'labeled', label: { name: 'pm:queue' }, created_at: '2026-11-14T21:10:08Z' }]), false);
    t('…another label in the minute is not ⑤', sameMinuteLabelled(born, [{ event: 'labeled', label: { name: 'area:ux' }, created_at: '2026-11-14T21:10:08Z' }]), false);
  }

  battery('the walk: every page, pull requests dropped, the count checked — INCOMPLETE on any gap, never clean');
  {
    const page = (n, from) => Array.from({ length: n }, (_, k) => card(from + k, ['area:data', 'pm:queue', 'priority:p2']));
    const board = (pages, total, extra = {}) => {
      const seen = [];
      const get = async (path) => {
        seen.push(path);
        if (path in extra) return extra[path];
        const m = /\/issues\?state=open&per_page=100&page=(\d+)$/.exec(path);
        if (m) return { status: 200, json: pages[Number(m[1]) - 1] ?? [] };
        if (path.startsWith('/search/issues')) return { status: 200, json: { total_count: total, incomplete_results: false } };
        return { status: 404, json: { message: 'Not Found' } };
      };
      return { get, seen };
    };
    const two = [page(100, 1), [...page(30, 101), { number: 999, pull_request: {}, labels: [] }, card(500, ['area:fleet'])]];
    const ok = board(two, 131);
    const r = await sweep({ repo: REPO, nowMs: NOW, get: ok.get });
    t('every page is read until a short one', r.pages, 2);
    t('pull requests are dropped from the count', r.enumerated, 131);
    t('a count equal to the platform\'s is complete', r.complete);
    t('⭐ ③ found the stateless card on page two — no cut at twelve', r.found[3].map((i) => i.number), [500]);
    t('⭐ …and with no window the verdict is PARTIAL, never FOUND or CLEAN, ⑤ NOT RUN named', verdictLine(r), 'sweep PARTIAL — ⑤ NOT RUN: no --since window; ①–④ and the area list found 1 card(s) owed a first touch. ⛔ Not a clean sweep: re-run with --since=ISO.');
    const short = await sweep({ repo: REPO, nowMs: NOW, get: board(two, 140).get });
    t('⭐ a walk short of the platform\'s count is INCOMPLETE, naming both numbers', [short.complete, short.why[0]], [false, 'the walk returned 131 open issue(s) and the platform counts 140']);
    t('…and its verdict is never clean', verdictLine(short).startsWith('sweep INCOMPLETE'));
    const flagged = await sweep({ repo: REPO, nowMs: NOW, get: board(two, 131, { [`/search/issues?q=${encodeURIComponent(`repo:${REPO} is:issue is:open`)}&per_page=1`]: { status: 200, json: { total_count: 131, incomplete_results: true } } }).get });
    t('a search that says incomplete_results is INCOMPLETE', flagged.complete, false);
    const refused = await sweep({ repo: REPO, nowMs: NOW, get: async () => ({ status: 403, json: { message: 'nope' } }) });
    t('a refused page is a prerequisite, never a verdict', typeof refused.prerequisite, 'string');
    const SINCE = Date.parse('2026-11-14T20:00:00Z');
    const born = card(77, ['pm:queue', 'area:ux', 'priority:p2'], { created_at: '2026-11-14T21:10:07Z' });
    const fifth = board([[born]], 1, { [`/repos/${REPO}/issues/77/events?per_page=100&page=1`]: { status: 500, json: null } });
    const unread = await sweep({ repo: REPO, nowMs: NOW, sinceMs: SINCE, get: fifth.get });
    t('⭐ a ⑤ card whose events cannot be read is UNJUDGED and the run INCOMPLETE', [unread.complete, unread.unjudged], [false, [77]]);
    const held = await sweep({ repo: REPO, nowMs: NOW, get: board([[card(500, ['area:fleet'], { assignees: [{ login: 'os-justin' }, { login: 'os-elon' }] }), card(501, ['area:fleet'], { assignees: [] })]], 2).get });
    const rowLines = renderText(held).split('\n').filter((l) => l.startsWith('    #50'));
    t('⭐ a row card\'s assignees are printed on its line — the touch puts it in pm:dispatched, never pm:queue', rowLines[0], '    #500 · updated 2026-11-14T18:00Z · assigned os-justin, os-elon · owes If-never-done: · card 500');
    t('…and an unassigned card\'s line carries no assignee words', rowLines[1], '    #501 · updated 2026-11-14T18:00Z · owes If-never-done: · card 501');
    t('⭐ every owed row prints the field the touch answers first, the key imported from the filing door, never spelled here', [rowLines.every((l) => l.includes(OWED_FIELD_NOTE)), OWED_FIELD_NOTE === ` · owes ${IF_NEVER_DONE_KEY}:`, readFileSync(SELF_PATH, 'utf8').includes("import { IF_NEVER_DONE_KEY } from './issue-create.filing-gate.mjs';")], [true, true, true]);
    t('…and the backstop rows print none: they are a daily read, not a touch owed', renderText(held).split('\n').filter((l) => l.includes('backstop')).some((l) => l.includes('owes')), false);
  }

  battery('the area and type backstop: an open card with no area:* or no issue type is listed daily, and never moves the first-touch verdict');
  {
    const BUG = { type: { name: 'Bug' } };
    t('the backstop sentence is a substring of triage-duties.md (a reworded rule reds here)', readFileSync(new URL(TRIAGE_RULE_PATH, REPO_ROOT), 'utf8').includes(AREA_BACKSTOP_PHRASE));
    t('a graded, queued card with no area:* is listed', lacksArea(card(1, ['pm:queue', 'priority:p2'])));
    t('…and the same card carrying one is not', lacksArea(card(1, ['pm:queue', 'priority:p2', 'area:data'])), false);
    t('⛔ a domain:* is no area', lacksArea(card(1, ['domain:spec', 'pm:queue', 'priority:p2'])));
    t('the label compares case-insensitively', lacksArea(card(1, ['Area:UX'])), false);
    t('⛔ a security card owes no area', lacksArea(card(1, ['security', 'pm:queue'])), false);
    t('the sweep\'s exclusions apply here too: tracking, status:parked, pm:seat, qa-run, eval-run', ['tracking', 'status:parked', 'pm:seat', 'qa-run', 'eval-run'].map((x) => lacksArea(card(1, [x]))), [false, false, false, false, false]);
    t('the type is read from the REST row\'s `type.name`', [issueTypeOf(card(1, [], BUG)), issueTypeOf(card(1, [], { type: 'Task' })), issueTypeOf(card(1, [])), issueTypeOf(card(1, [], { type: { name: ' ' } }))], ['Bug', 'Task', null, null]);
    t('⭐ an area-routed card with no issue type is listed for its type', [lacksArea(card(1, ['area:data', 'pm:queue'])), lacksType(card(1, ['area:data', 'pm:queue']))], [false, true]);
    t('…and the same card carrying one is not', lacksType(card(1, ['area:data', 'pm:queue'], BUG)), false);
    t('the exclusions apply to the type row too', ['tracking', 'status:parked', 'pm:seat', 'qa-run', 'eval-run'].map((x) => lacksType(card(1, [x]))), [false, false, false, false, false]);
    t('the epic\'s type exemption is the rule\'s own sentence (a reworded rule reds here)', readFileSync(new URL(TRIAGE_RULE_PATH, REPO_ROOT), 'utf8').includes(TYPE_EXEMPT_PHRASE));
    t('⭐ an epic card draws no type row, while a `pm:epic` card missing an area still draws the area row', [lacksType(card(1, ['pm:epic', 'area:ai'])), lacksType(card(1, ['PM:Epic'])), lacksArea(card(1, ['pm:epic'])), lacksArea(card(1, ['pm:epic', 'area:ai']))], [false, false, true, false]);
    t('⛔ …so `pm:epic` is no exclusion: only the type row excuses it, and a claimed epic with no area is still listed', [EXCLUDED_LABELS.includes(EPIC_LABEL), lacksArea(card(1, ['pm:epic', 'pm:dispatched']))], [false, true]);
    const rows = [card(41, ['pm:queue', 'priority:p2', 'area:build'], BUG), card(42, ['domain:spec', 'pm:queue', 'priority:p2'], BUG), card(43, ['security', 'pm:dispatched', 'priority:p1']), card(44, ['pm:queue', 'priority:p2', 'area:data'])];
    const get = async (p) => (p.startsWith('/search') ? { status: 200, json: { total_count: 4, incomplete_results: false } } : { status: 200, json: p.endsWith('page=1') ? rows : [] });
    const r = await sweep({ repo: REPO, nowMs: NOW, sinceMs: Date.parse('2026-11-14T20:00:00Z'), get });
    t('the walk lists exactly the card with no area and exactly the cards with no type — a security card among them', [r.noArea.map((i) => i.number), renderJson(r).no_area, r.noType.map((i) => i.number), renderJson(r).no_type], [[42], [42], [43, 44], [43, 44]]);
    t('⭐ …and neither is a first-touch debt beyond ②: only the domain-only card is owed, and the verdict counts it alone', [[...r.hits], verdictLine(r), sweepExit(r)], [[42], 'sweep FOUND 1 card(s) owed a first touch', EXIT_OK]);
    t('the text names each count and card, after the five rows and before the verdict', renderText(r).split('\n').slice(-3, -1), ['area:* backstop (daily, not part of the verdict) — open cards with no area:*: 1 · all of them: #42', 'issue type backstop (daily, not part of the verdict) — open cards with no issue type: 2 · all of them: #43 #44']);
  }

  battery('the North Star area list: the labels are read from its table, and a retired or a second area:* is owed a first touch in the verdict');
  {
    const northStar = readNorthStarFile();
    t('the one-area sentence is a substring of the North Star (a reworded rule reds here)', northStar.includes(NORTH_STAR_AREA_RULE));
    t('…and so is the sentence that leaves cloud\'s areas to cloud, which is why the row is asked on this board alone', [northStar.includes(NORTH_STAR_OTHER_REPOS_PHRASE), NORTH_STAR_REPOS], [true, [REPO]]);
    const live = northStarAreas(northStar);
    t('⭐ the live table reads: at least one label, every one an area:* — read, never copied into this file', [live.ok, live.ok && live.areas.length > 0, live.ok && live.areas.every((a) => /^area:[a-z0-9-]+$/.test(a))], [true, true, true]);
    const code = readFileSync(SELF_PATH, 'utf8').split('\n// Self-test — floor')[0];
    t('⛔ the code above the self-test spells no area label at all — the list lives only in the table', [code.length < readFileSync(SELF_PATH, 'utf8').length, code.match(/'area:[a-z]/gi)], [true, null]);
    const table = ['intro', '| Area | What | Status |', '|:--|:--|:--|', '| `area:alpha` Alpha | a | stable |', '| Security (no label) | private | — |', '| `Area:Beta` Beta | b | stable |', '', '| `area:gamma` | another table | — |'].join('\n');
    t('a synthetic table: labels in table order, lower-cased, the unlabelled row skipped, the table ending at its first non-row line', northStarAreas(table), { ok: true, areas: ['area:alpha', 'area:beta'] });
    t('⛔ no table, no labelled row, or a label named twice is an error, never an empty list', [northStarAreas('no table here').ok, northStarAreas('| Area | x |\n|:--|:--|\n| Security | x |').ok, northStarAreas('| Area | x |\n| `area:alpha` | 1 |\n| `area:alpha` | 2 |').ok], [false, false, false]);
    const AREAS = ['area:alpha', 'area:beta'];
    const off = (labels, extra) => offListArea(card(1, labels, extra), { areas: AREAS, nowMs: NOW });
    t('⭐ a legacy area is off the list', off(['area:studio', 'pm:queue', 'priority:p2']));
    t('⭐ two areas are off the list, even when both are on it', off(['area:alpha', 'area:beta', 'pm:queue', 'priority:p2']));
    t('…a listed area beside a legacy one is off it too', off(['area:alpha', 'area:studio']));
    t('⭐ control: exactly one listed area is clean, case-insensitively', [off(['area:alpha', 'pm:queue', 'priority:p2']), off(['Area:Beta'])], [false, false]);
    t('a card with no area:* is not this row\'s (①/② and the area backstop list it)', off(['pm:queue', 'priority:p2']), false);
    t('the sweep\'s exclusions and a security card are not on the row; a card mid-relabel is not yet', [...['tracking', 'status:parked', 'pm:seat', 'qa-run', 'eval-run', 'security'].map((x) => off(['area:studio', x])), off(['area:alpha', 'area:beta'], { updated_at: FRESH })], [false, false, false, false, false, false, false]);
    const [first, second] = live.ok ? live.areas : [];
    const rows = [card(61, ['area:studio', 'pm:queue', 'priority:p2']), card(62, [first, second, 'pm:queue', 'priority:p2'].filter(Boolean)), card(63, [first, 'pm:queue', 'priority:p2'].filter(Boolean))];
    const boardOf = (list) => async (p) => (p.startsWith('/search') ? { status: 200, json: { total_count: list.length, incomplete_results: false } } : { status: 200, json: p.endsWith('page=1') ? list : [] });
    const r = await sweep({ repo: REPO, nowMs: NOW, sinceMs: Date.parse('2026-11-14T20:00:00Z'), get: boardOf(rows) });
    t('⭐ against the live table: the legacy-area card and the two-area card are listed, the one-area control is not, and the verdict counts them', [live.ok && !live.areas.includes('area:studio'), r.offList.map((i) => i.number), [...r.hits].sort(), verdictLine(r), sweepExit(r)], [true, [61, 62], [61, 62], 'sweep FOUND 2 card(s) owed a first touch — 2 of them off the North Star area list', EXIT_OK]);
    t('the text prints the row with each card\'s areas, before the backstops; the JSON carries the list read and the cards', [renderText(r).split('\n').filter((l) => l.startsWith('area list') || l.startsWith('    #61')), renderJson(r).off_list_area, renderJson(r).owed, renderJson(r).north_star_areas], [[`area list (${NORTH_STAR_PATH}: ${live.ok ? live.areas.length : 0} areas) — ${AREA_LIST_ROW}: 2`, '    #61 · area:studio · owes If-never-done: · card 61'], [61, 62], [61, 62], live.ok ? [...live.areas] : null]);
    const elsewhere = await sweep({ repo: 'objectstack-ai/cloud', nowMs: NOW, sinceMs: Date.parse('2026-11-14T20:00:00Z'), get: boardOf(rows), readNorthStar: () => { throw new Error('must not be read'); } });
    t('⛔ another board\'s areas are its own: the row is not asked, the North Star not read, and its cards owe nothing here', [elsewhere.prerequisite, elsewhere.offListRun, elsewhere.offList, [...elsewhere.hits], renderJson(elsewhere).north_star_areas, renderText(elsewhere).includes('area list — ' + AREA_LIST_ROW + ': not asked')], [undefined, false, [], [], null, true]);
    const unread = await sweep({ repo: REPO, nowMs: NOW, get: boardOf(rows), readNorthStar: () => { throw new Error('ENOENT'); } });
    const tableless = await sweep({ repo: REPO, nowMs: NOW, get: boardOf(rows), readNorthStar: () => 'a North Star with no area table' });
    t('⭐ a North Star that cannot be read, or carries no table, is PREREQUISITE NOT MET — never a row that passes every card', [typeof unread.prerequisite, typeof tableless.prerequisite, String(tableless.prerequisite).includes(NORTH_STAR_TABLE_HEADER)], ['string', 'string', true]);
  }

  battery('the asks row: a question to the maintainer outside the decision box is owed a first touch, with its execution cards and its pull request');
  {
    const rule = readFileSync(new URL(TRIAGE_RULE_PATH, REPO_ROOT), 'utf8');
    t('the asks sentence is a substring of triage-duties.md (a reworded rule reds here)', rule.includes(ASK_RULE_PHRASE));
    // The measured case: a topic whose body asks, the execution card under it, and the pull request whose 速读 asks.
    const SINCE = Date.parse('2026-11-14T20:00:00Z');
    const ASKING = '与原约定不同的一点:本专题让旁白在步骤里可见,请维护者在评审时确认。';
    const BRIEF = 'Fixes #40245\n\nPart of #40244\n\n## 维护者速读\n- 为什么做:现在答复要整篇写完才一次性出现。\n- 要你做什么:请确认一点。这里让旁白显示在展开的步骤里,仍不保存。\n';
    const topic = (labels = ['pm:epic', 'area:ai'], extra = {}) => card(40244, labels, { body: ASKING, ...extra });
    const child = card(40245, ['pm:dispatched', 'area:ai', 'priority:p2'], { parent_issue_url: `https://api.github.com/repos/${REPO}/issues/40244`, assignees: [{ login: 'os-example' }], body: 'Part of the topic.' });
    const pull = (body = BRIEF) => ({ number: 40277, title: 'pull 40277', pull_request: {}, labels: [], created_at: OLD, updated_at: OLD, body });
    const boardOf = (rows, threads = {}, extra = {}) => {
      const seen = [];
      const get = async (p) => {
        seen.push(p);
        if (p in extra) return extra[p];
        if (p.startsWith('/search')) return { status: 200, json: { total_count: rows.filter((x) => !x.pull_request).length, incomplete_results: false } };
        const m = /\/issues\/(\d+)\/comments\?/.exec(p);
        if (m) return { status: 200, json: p.endsWith('page=1') ? (threads[m[1]] ?? []) : [] };
        return { status: 200, json: p.endsWith('page=1') ? rows : [] };
      };
      return { get, seen };
    };
    const run = (rows, threads, extra) => sweep({ repo: REPO, nowMs: NOW, sinceMs: SINCE, get: boardOf(rows, threads, extra).get });
    const r = await run([topic(), child, pull()]);
    t('⭐ the topic that asks and the pull request whose 速读 asks are both owed a first touch, and the verdict counts them', [[...r.hits].sort(), verdictLine(r), sweepExit(r)], [[40244, 40277], 'sweep FOUND 2 card(s) owed a first touch — 2 of them asking the maintainer outside the decision box', EXIT_OK]);
    t('⭐ the pull request is still dropped from the count the platform is compared with', [r.enumerated, r.complete], [2, true]);
    const text = renderText(r).split('\n');
    t('⭐ the row prints the phrase, and the execution card under the topic with its state and assignee — the card the touch blocks', text.filter((l) => l.startsWith('asks —') || l.startsWith('    #40244')), [`asks — ${ASK_ROW}: 2`, '    #40244 · asks 「请维护者在评审时确认」 (zh-please-confirm) · execution cards under it → pm:blocked + Blocked-by: #40244: #40245 (pm:dispatched · assigned os-example) · card 40244']);
    t('…and the pull request with the cards it names', text.find((l) => l.startsWith('    PR #40277')), '    PR #40277 · its 速读 asks 「请确认一点。这里让旁白显示在展开的步骤里,仍不保存。」 with no Ruling-ref: line · names #40244 (Part of), #40245 (Fixes)');
    t('the JSON carries the row: the card, its phrase ids, its execution cards, and the pull request', [renderJson(r).asks_outside_box, renderJson(r).owed], [{ cards: [{ number: 40244, phrases: ['zh-please-confirm'], execution_cards: [40245] }], pulls: [{ number: 40277, cards: [40244, 40245] }] }, [40244, 40277]]);
    const boxed = await run([topic(['pm:epic', 'area:ai', 'needs-user-decision']), child, pull()]);
    t('⭐ control: with the topic in the decision box nothing is listed — the ask is where it belongs, and the pull request\'s card is under it', [[...boxed.hits], boxed.asks.cards.length + boxed.asks.pulls.length, verdictLine(boxed)], [[], 0, 'sweep CLEAN — no card owed a first touch']);
    const RULING = { id: 7511929181, user: { login: 'objectstack-fleet[bot]' }, created_at: '2026-11-14T19:00:00Z', body: 'triage@os-example · os-example · session_01EXAMPLE0000000000000000\n\n## Ruling: A\n\n> 就是 A' };
    const ruled = await run([topic(), child], { 40244: [RULING] });
    t('⭐ control: a ruling recorded on the topic as a comment answers it — one thread read, nothing listed', [[...ruled.hits], ruled.asks.cards], [[], []]);
    const stranger = await run([topic(), child], { 40244: [{ ...RULING, user: { login: 'someone-else' } }] });
    t('⛔ …while the same comment from an account the record leg does not trust answers nothing', stranger.asks.cards.map((c) => c.issue.number), [40244]);
    const unread = await run([topic(), child], {}, { [`/repos/${REPO}/issues/40244/comments?per_page=100&page=1`]: { status: 500, json: null } });
    t('⛔ a thread that cannot be read leaves the card listed and the run INCOMPLETE, never clean', [unread.complete, unread.why, unread.asks.cards.length], [false, ['the asks row could not read the thread of #40244'], 1]);
    const quiet = await run([card(7, ['area:data', 'pm:queue', 'priority:p2'], { body: 'A defect with a repro. The sweep reads 「请维护者确认」 as an ask.' })]);
    t('control: a card that only MENTIONS such a phrase asks nothing, and no thread is read for it', [quiet.asks, verdictLine(quiet)], [{ cards: [], pulls: [], unread: [] }, 'sweep CLEAN — no card owed a first touch']);
  }

  battery('the CLI: what a typo must never mean, and the exits a patrol reads');
  {
    t('an unknown flag is refused', parseOptions(['--sinse=2026-11-14T00:00:00Z']).ok, false);
    t('a bad time is refused', parseOptions(['--since=yesterday']).ok, false);
    t('a window in the future is refused', parseOptions(['--since=2030-01-01T00:00:00Z'], { nowMs: NOW }).ok, false);
    t('the repo defaults to the sweep board', parseOptions([], { env: {} }).options.repo, 'objectstack-ai/objectstack');
    const quiet = (fn) => async (...a) => {
      const [l, e] = [console.log, console.error];
      console.log = () => {};
      console.error = () => {};
      try {
        return await fn(...a);
      } finally {
        console.log = l;
        console.error = e;
      }
    };
    const emptyBoard = async (p) => (p.startsWith('/search') ? { status: 200, json: { total_count: 0 } } : { status: 200, json: [] });
    const clean = await quiet(main)(['--repo=objectstack-ai/objectstack', '--since=2026-11-14T20:00:00Z'], { env: {}, nowMs: NOW, get: emptyBoard });
    t('an empty complete board, all five run, exits 0', clean, EXIT_OK);
    const partial = await quiet(main)(['--repo=objectstack-ai/objectstack'], { env: {}, nowMs: NOW, get: emptyBoard });
    t('⭐ the same board with no --since (⑤ NOT RUN) exits 4, never 0', partial, EXIT_INCOMPLETE);
    t('…and its verdict is PARTIAL, never CLEAN', verdictLine({ complete: true, hits: new Set(), fifthRun: false }).startsWith('sweep PARTIAL'));
    const gap = await quiet(main)([], { env: {}, nowMs: NOW, get: async (p) => (p.startsWith('/search') ? { status: 200, json: { total_count: 3 } } : { status: 200, json: [] }) });
    t('⭐ a count gap exits 4 (INCOMPLETE)', gap, EXIT_INCOMPLETE);
    const down = await quiet(main)([], { env: {}, nowMs: NOW, get: async () => ({ status: 0, json: null }) });
    t('an unanswered read exits 3', down, EXIT_PREREQUISITE);
  }

  const failed = cases.filter((x) => !x.ok);
  for (const f of failed) console.error(`  ✗ ${f.name} — ${f.detail}`);
  const floor = [];
  const declared = Object.keys(SELF_TEST_BATTERIES);
  if (declared.length < SELF_TEST_BATTERY_FLOOR) floor.push(`the battery ledger declares ${declared.length} batteries, below its floor of ${SELF_TEST_BATTERY_FLOOR}`);
  for (const [name, count] of batteryCases) if (!(name in SELF_TEST_BATTERIES)) floor.push(`self-test battery "${name}" registered ${count} case(s) but is not declared in SELF_TEST_BATTERIES`);
  for (const name of declared) {
    const count = batteryCases.get(name) ?? 0;
    if (count < SELF_TEST_BATTERIES[name]) floor.push(count === 0 ? `self-test battery "${name}" DID NOT RUN` : `self-test battery "${name}" registered ${count} case(s), below its pinned floor of ${SELF_TEST_BATTERIES[name]}`);
  }
  for (const f of floor) console.error(`  ✗ ${f}`);
  if (failed.length || floor.length) {
    console.error(`✗ first-touch-sweep self-test: ${failed.length} of ${cases.length} case(s) failed${floor.length ? `, ${floor.length} floor breach(es)` : ''}.`);
    selfTestReachedVerdict = true;
    return 1;
  }
  console.log(`✓ first-touch-sweep self-test: ${cases.length} cases pass across ${declared.length} batteries — offline, no network.`);
  selfTestReachedVerdict = true;
  return 0;
}

if (isEntrypoint(import.meta.url)) {
  const argv = process.argv.slice(2);
  if (argv.includes('--self-test')) {
    selfTest().then((code) => {
      if (!selfTestReachedVerdict) {
        console.error('\n✗ first-touch-sweep self-test: selfTest() returned without reaching its verdict, so no success line was\nprinted. Exiting 0 here would report a self-test that never finished as one that passed.\n');
        process.exit(1);
      }
      process.exit(code);
    });
  } else {
    const rearmed = rearmThroughProxy(argv);
    if (rearmed !== null) process.exit(rearmed);
    main(argv).then((code) => process.exit(code));
  }
}
