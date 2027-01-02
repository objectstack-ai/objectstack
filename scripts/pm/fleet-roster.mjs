#!/usr/bin/env node
// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * fleet-roster — regenerate the pinned 「车队总表」 issue: which account holds
 * which lane seat, and what each seat has in flight (#25416).
 *
 *   node scripts/pm/fleet-roster.mjs [--repos o/a,o/b,…] [--json]             # read GitHub, print the table (or the rows)
 *   node scripts/pm/fleet-roster.mjs [--repos …] --write <n> [--board o/r] [--dry-run]
 *   node scripts/pm/fleet-roster.mjs --fixture <file.json> [--json] [--now <iso>]   # offline, from a snapshot
 *   node scripts/pm/fleet-roster.mjs --health [--repos …] [--json] [--fixture <file.json>] [--now <iso>]   # read-only
 *   node scripts/pm/fleet-roster.mjs --self-test                                # offline, no network
 *
 * ## `--health` — the round report's five health indicators (read-only, never writes)
 *
 * `seat-lifecycle.md` 〈轮次报告与节奏〉 defines five indicators and `dispatch-runbook.md` 〈分诊两级盘点细则〉 how
 * each is read; a seat retyped both every round. `--health` prints them, one line each, under a header with the
 * reading time and the repos read (`HEALTH_RULE_FILES` pins every phrase it is built from):
 *
 *   1  可派发库存 — open `pm:queue` issues with no assignee, per repo and total. The TREND is never printed: it needs
 *      an earlier reading of the same count and none is durable (the roster body carries the inbox line only), so it
 *      is a named unread leg.
 *   2  决策箱 — `决策卡 N · 待您审合 PR M` by `inboxTotals`, never summed; and the decision cards an open card names
 *      on a `Blocked-by:` line, computed now by `blockerTargetsFor` (body of every open card, thread of every
 *      `pm:blocked` card), across every repo read.
 *   3  finding — the bare `finding` label count (= the ungraded count: a held card has changed label), median age.
 *   4  裸卡 — first-touch-sweep's disjunction ① from the sweep's OWN walk (no separate query, the runbook's bare-card
 *      exception), median age = first-touch debt; the ungraded count apart, from disjunction ④.
 *   5  发版阻塞 — open `priority:p0` issues summed over the two release boards the rule names, the main repo and
 *      cloud (`RELEASE_BOARD_REPOS`), whatever `--repos` holds: a board in `--repos` is read off its walk, a board
 *      outside it by its platform count alone, and a board that does not answer is a named gap. What 窗内 bounds is
 *      not machine-readable from the rule text, so it stays a named unread leg. The total open count is
 *      deliberately not an indicator.
 *
 * One walk per repo: `first-touch-sweep.mjs`'s `sweep()` runs with an injected reader that also keeps the rows it
 * walked, so ①/④ and every other indicator come off one enumeration that already equals the platform's open count.
 * Each label count is then checked against its platform reading, `GET /search/issues?q=…&per_page=1`'s
 * `total_count` (runbook 之三 and 「每条枚举比对返回数与 totalCount」): a gap, an unread thread, an unread leg of the
 * walk or an unreadable repo makes the run INCOMPLETE with the gap named — ⛔ never a clean-looking number.
 *
 * Exits under `--health`: 0 complete · 2 usage (`--health --write` included) · 3 no repo answered, or the fixture
 * has no `health` section · 4 INCOMPLETE (`EXIT_INCOMPLETE`; 4 is `EXIT_REFUSED` under `--write`, and the two modes
 * never run together).
 *
 * ## A view, never a second tracker
 *
 * Protocol rule 5 (`cross-repo-coordination.md`) forbids a second tracker: the
 * `pm:*` labels are the state machine and the seat posts are the seat record.
 * So every cell below is DERIVED from a GitHub fact at generation time, and the
 * roster issue's body is overwritten whole on every `--write` — the body opens
 * with `ROSTER_MARKER`, and a hand edit lasts until the next run. Nothing reads
 * the roster back as input; it is for the maintainer's eyes. One exception: a
 * `--write` carries over the rows of the repositories it did not read (below).
 *
 * ## Where each column comes from (per repo in `--repos`, all repo-scoped REST)
 *
 *   seat rows        open issues labelled `pm:seat`; the title is the status
 *                    board `[PM seat] <name> — <status>` (seat-post-protocol.md):
 *                    lane = the name's first token (`domain:x`, `repo:x`,
 *                    `director`, `triage`); seat = `· seat N` or `repo:x#N`,
 *                    else 1; repo = `repo:x`'s repo, else `@ <repo>`, else the
 *                    repo the post lives on. A name opening `LANE@ACCOUNT` (the
 *                    account attached, `seatTitleAccount`) is a seat named by
 *                    its account: seat = `@account`, a row of its own, never
 *                    seat 1 and never a board.
 *   epic rows        an open `pm:epic` PARENT — sub-issues under it AND a
 *                    `session_…` registration in its body, the paired
 *                    delegation signal (`seat-lifecycle.md` 〈Epic 子树车道〉;
 *                    H45's `h45DelegationNodeSignals`, both halves) — or a
 *                    registered `pm:epic` issue an open mailbox names (a
 *                    parent delegated before its first sub-issue; a child is
 *                    never a seat's mailbox) is lane `epic:#<n>`, with no seat
 *                    post: one row per `epic:#<n>#<k>` seat holding an open
 *                    mailbox, matched by its slug `epic-<n>-<k>` as the mailbox
 *                    column is (seat k, seated by the mailbox's login — opened
 *                    at seating, closed at hand-over), else one row, seat 1,
 *                    status unknown, so an epic seat nobody can ring shows as
 *                    one. No epic in-flight or ruling is read, so an epic row
 *                    is never 「疑似撞墙」.
 *   account          the login after 🟢 in the title, else the post's first
 *                    assignee while seated. `🟢 Routine` reads as Routine.
 *   project          「由 X 账户的项目负责」 in the title or body — the line
 *                    a project-held seat carries.
 *   in flight        open `pm:dispatched` cards of the lane assigned to the
 *                    seat's account. A `repo:x` lane is every card of repo x
 *                    plus the post's own repo's cards labelled `repo:x`; a
 *                    `domain:x` row (a retired domain seat) owns no card — a
 *                    card's `domain:*` label no longer decides who holds it. An account
 *                    on two seats of one lane shows them on its lowest seat
 *                    only; the other reads `= seat N`. An `l2-review` seat (old spelling `review`)
 *                    (`lanes/l2-review.md`) holds no card: its in-flight is the
 *                    open pulls whose CURRENT head a live
 *                    `Contract-review-claim:` signed `l2-review#N` (or `review#N`) holds, read
 *                    off the signed-comment read below — per seat, so two
 *                    L2 seats never share and never read `= seat N`.
 *   awaiting ruling  open `needs-user-decision` cards of the lane (issues, not
 *                    pulls): on the seat whose account is assigned, else on
 *                    the lane's lowest seated seat number, else its lowest.
 *   awaiting merge   open pulls carrying `pm:awaiting-merge` — the PR half of
 *                    the maintainer's inbox (SKILL.md 复核 ②; PRs only, ⛔ never
 *                    an issue) — that close an in-flight card of the seat,
 *                    attributed exactly as awaiting landing is. No new read:
 *                    the labels ride on the open-pulls listing. The line under
 *                    the table counts the two inboxes apart, every repo in:
 *                    「决策卡 N · 待您审合 PR M」, never summed.
 *   awaiting landing open pulls on a `claude/` head that close an in-flight
 *                    card of the seat (`Fixes|Closes|Resolves #n`) and carry a
 *                    review verdict — a `## 席位核对` comment whose verdict
 *                    is ACCEPT, inline on the heading or on a line below it
 *                    (`seat-record.mjs`), or a `## Contract review` with
 *                    `VERDICT: PASS`. ⛔ `pm:mailbox` pulls never count
 *                    (`LEDGER_EXCLUSION`).
 *   wall note        a line-initial `Wall:` (or `撞墙:`) line in the post
 *                    body, the seat's own record of a usage wall.
 *   last activity    the newest of the seat's own traces: the post's
 *                    `updated_at`, its in-flight cards', its mailbox pull's
 *                    (the column below), and every comment of the last
 *                    `STALE_HOURS` signed `LANE#N · ACCOUNT · SESSION` on its
 *                    first line with THIS row's lane and seat — by seat, ⛔
 *                    never by account, so a seat whose account also holds a
 *                    lower seat of its lane (in flight `= seat N`) still reads
 *                    its own work. A seated seat older than `STALE_HOURS` with
 *                    no wall note is flagged 「疑似撞墙」. The comment read
 *                    stops at `STALE_HOURS`, so a flagged row's age can read
 *                    older than a signed comment past that window; the flag
 *                    is exact. ⛔ No flag on a `repo:x` seat where repository x
 *                    was not read: its work there is unseen.
 *   mailbox          open `pm:mailbox` pulls of the SEAT, whichever account
 *                    holds it: the seat on the body's first line
 *                    `Mailbox-of: <seat> · <login>`, or the head
 *                    `mailbox/<login>/<seat-slug>` (`mailboxOwner`, the
 *                    opener's one reading). A legacy per-login mailbox names
 *                    no seat, and an account holds several seats, so which of
 *                    them reads it cannot be told: it is listed under the
 *                    table as assigned to no seat, ⛔ never shown on the
 *                    login's rows. So is a per-seat one whose seat no post
 *                    or epic parent carries.
 *
 * The footer names the generation time and every read made, so a reader can
 * re-run each one.
 *
 * ## A repository that does not answer
 *
 * Every read is the calling session's own GitHub access, so a run reads on past
 * a repository it cannot read, as `--health` does, and names it under the table
 * with the reason (`--json`: `unread`). Of such a repository nothing is used: a
 * read that fails halfway drops what came before it. The printed table exits
 * 4, INCOMPLETE. When no repository answered there is no table: exit 3.
 *
 * The roster is a public issue. So a `--write` that names no `--repos` leaves a
 * private repository out, by that repository's own answer, and names it as a
 * gap; one whose answer does not say counts as not read. `--repos` writes it.
 *
 * ## `--write <n>` — one stroke, one body, no comment
 *
 * Reads issue n on `--board` (default objectstack-ai/objectstack) first and
 * REFUSES (exit 4) unless it is an open issue labelled `tracking` whose body is
 * empty or already opens with `ROSTER_MARKER`, so a mistyped number can never
 * overwrite a card. The rows of a repository this run did not read are then taken
 * from the old body and kept as they are, at the end of the table, each marked
 * with the time of the run that read it (`keptRows`): the repository did not
 * answer, is private, or `--repos` does not name it. Such a row goes when a later run reads
 * its repository; the row of a retired repository is removed from the body by
 * hand. Then ONE relay stroke, `issue_patch` of the body, through
 * `fleet-write/dispatch.mjs` as `objectstack-fleet[bot]`. The roster issue is
 * created once by a seat through the relay and pinned by the maintainer; this
 * script never creates, pins or comments. It has no schedule: any
 * seat/takeover/handover calls it.
 *
 * ## Exit codes
 *
 *   0   printed, every repository read — or written, a gap named in the body.
 *   2   usage, or the validator refused the stroke. Nothing was sent.
 *   3   prerequisite: no repository answered, the roster issue could not be read,
 *       or the fixture could not be read. Nothing was written.
 *   4   without `--write`, INCOMPLETE: printed, and a repository was not read.
 *       Under `--write`, refused on the board's state: it names no roster issue.
 *   5+  the relay's own exit (`fleet-write/dispatch.mjs` ladder), passed through.
 */

import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import process from 'node:process';
import { fileURLToPath } from 'node:url';

import { isEntrypoint } from '../invoked-as.mjs';
import { validateStroke } from './fleet-write/validate.mjs';
import { ghApi, PER_PAGE, readAllPages } from './gh-pages.mjs';
// The mailbox label, its ledger exclusion, its branch prefix and the reading of
// whose mailbox a pull is have ONE owner, the mailbox opener (#25417, keyed by
// seat since #27637); this file reads them, never re-spells them.
import * as mailboxOpen from './mailbox-open.mjs';
import { isL2ReviewLane, L2_REVIEW_LANE, LEDGER_EXCLUSION, MAILBOX_BRANCH_PREFIX, MAILBOX_LABEL, mailboxOwner, SEAT_EPIC_KIND, seatKey } from './mailbox-open.mjs';
// The seat signature line has ONE spelling, check-half-states' `SEAT_SIGNATURE_LINE`; this file reads it, never
// re-spells it. The relay that imports `ROSTER_MARKER` from here (`fleet-write/dispatch.mjs`) already imports
// check-half-states itself, so this import loads nothing new there. The opener's lane-word lists cannot import it
// (the patrol loads the opener lazily, so that edge would be a cycle); the self-test holds the two equal.
import { GOVERNED_PR_AWAITING_MERGE_LABEL, readSignatureLine, SEAT_SIGNATURE_LINE, seatIdOf, seatMarkOf, seatNameId, seatNumbersOf, seatTitleAccount, signedSeatId, withSeatNumbers } from './check-half-states.mjs';
// `--health`'s reverse read and the inbox label: the shared `Blocked-by:` reader (body and thread, cross-repo keyed)
// and the decision label, imported, never re-spelled.
import { blockerTargetsFor, DECISION_INBOX_LABEL } from './check-half-states.mjs';
import { contractReviewClaimLapse, readContractReviewClaim } from './record-recognisers.mjs';
// The seat record's heading and verdict have ONE reading, shared with H69 in
// check-half-states; this file asks it, never re-spells the heading.
import * as seatRecord from './seat-record.mjs';
import { seatRecordAccepts } from './seat-record.mjs';

const SELF_PATH = fileURLToPath(import.meta.url);
const PM_DIR = dirname(SELF_PATH);
const REPO_ROOT = join(PM_DIR, '..', '..');
const FIXTURE_PATH = join(PM_DIR, 'fleet-roster.fixture.json');

export const EXIT_OK = 0;
export const EXIT_USAGE = 2;
export const EXIT_PREREQUISITE = 3;
export const EXIT_REFUSED = 4;
/** `--health`: a gap, an unread leg or an unreadable repo; the printed table: an unreadable repo. Shares 4 with `EXIT_REFUSED`, which only `--write` answers. */
export const EXIT_INCOMPLETE = 4;

/**
 * The repositories a run reads when `--repos` names none: every one where a seat post lives. A post lives in the
 * repository its seat runs, or in objectstack (`seat-post-protocol.md`), so the list is the governed roster
 * (`GOVERNED_REPOS`, `check-governed-merges.mjs`) without `REPOS_WITHOUT_POSTS`; the self-test holds the two equal, so
 * a repository that joins the roster is added here too. Few sessions can read all of them: a run reads on past one it
 * cannot read and names it. The list is spelled out, not imported: the relay loads this file for `ROSTER_MARKER`.
 */
export const DEFAULT_REPOS = Object.freeze(['objectstack', 'objectos', 'hotcrm', 'mobile', 'hoterp', 'hotservice', 'hotpsa', 'hothr'].map((name) => `objectstack-ai/${name}`));
/** The governed repositories that hold no seat post, each with the reason. */
export const REPOS_WITHOUT_POSTS = Object.freeze({
  'objectstack-ai/cloud': 'its seats post in objectstack, by custom (`seat-post-protocol.md`)',
  'objectstack-ai/objectui': 'its code is `ui/` in objectstack and no seat runs that repository',
});
export const DEFAULT_BOARD = 'objectstack-ai/objectstack';
export const ROSTER_LABEL = 'tracking';
export const ROSTER_MARKER = '<!-- fleet-roster: generated by scripts/pm/fleet-roster.mjs — every --write replaces this body; never edit by hand -->';
export const STALE_HOURS = 6;
export const SUSPECTED_WALL = '疑似撞墙';


const CARD_BRANCH_PREFIX = 'claude/';
const REPO_SHAPE = /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/;
const LOGIN_SHAPE = /^[A-Za-z0-9](?:[A-Za-z0-9]|-(?=[A-Za-z0-9])){0,38}$/;
const SESSION_SHAPE = /^(?:session|cse)_[A-Za-z0-9]+$/;
const NOT_A_LOGIN = new Set(['routine', 'held', 'vacant', 'paused']);
const STATUS_BY_MARK = Object.freeze({ '🟢': 'seated', '⏳': 'vacant', '🔴': 'vacant', '⏸️': 'paused', '⏸': 'paused' });

// ---------------------------------------------------------------------------
// The pure core
// ---------------------------------------------------------------------------

export function parseArgs(argv) {
  const opts = { repos: [...DEFAULT_REPOS], reposGiven: false, board: DEFAULT_BOARD, write: null, fixture: null, now: null, json: false, dryRun: false, health: false, selfTest: false, help: false, errors: [] };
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
    else if (a === '--health') opts.health = true;
    else if (a === '--repos') {
      const v = value(a);
      if (v !== null) opts.repos = v.split(',').map((s) => s.trim()).filter(Boolean);
      opts.reposGiven = true;
    } else if (a === '--board') opts.board = value(a);
    else if (a === '--fixture') opts.fixture = value(a);
    else if (a === '--now') opts.now = value(a);
    else if (a === '--write') {
      const v = value(a);
      if (v !== null) opts.write = /^[1-9][0-9]*$/.test(v) ? Number(v) : NaN;
    } else opts.errors.push(`unrecognised argument \`${a}\``);
  }
  if (opts.help || opts.selfTest) return opts;
  if (!opts.repos.length) opts.errors.push('--repos names no repository');
  for (const r of opts.repos) if (!REPO_SHAPE.test(r)) opts.errors.push(`--repos entry ${JSON.stringify(r)} is not shaped owner/name`);
  if (new Set(opts.repos).size !== opts.repos.length) opts.errors.push('--repos names a repository twice');
  if (opts.board !== null && !REPO_SHAPE.test(opts.board)) opts.errors.push(`--board ${JSON.stringify(opts.board)} is not shaped owner/name`);
  if (Number.isNaN(opts.write)) opts.errors.push('--write takes an issue number');
  if (opts.health && opts.write !== null) opts.errors.push('--health is read-only and never writes; --write is a separate run');
  if (opts.write !== null && opts.json) opts.errors.push('--write writes the table; --json prints rows — pick one');
  if (opts.write !== null && opts.fixture !== null) opts.errors.push('--write never writes a fixture snapshot');
  if (opts.dryRun && opts.write === null) opts.errors.push('--dry-run only qualifies --write');
  if (opts.now !== null && Number.isNaN(Date.parse(opts.now))) opts.errors.push(`--now ${JSON.stringify(opts.now)} is not a timestamp`);
  return opts;
}

const labelNames = (x) => (Array.isArray(x?.labels) ? x.labels.map((l) => (typeof l === 'string' ? l : l?.name)).filter(Boolean) : []);
const assigneeLogins = (x) => (Array.isArray(x?.assignees) ? x.assignees.map((a) => (typeof a === 'string' ? a : a?.login)).filter(Boolean) : []);
const lc = (s) => String(s ?? '').toLowerCase();

/** A seat title's lane token: `kind:name`, the L2 seat's word (the one bare lane word that is not all letters), or a bare word. */
const SEAT_TITLE_TOKEN = new RegExp(`^([a-z]+:[A-Za-z0-9._-]+|${L2_REVIEW_LANE}|[a-z]+)`);

/** One seat post's title (and body) → its seat fields, or null when the title is not a status board. Pure. */
export function parseSeat(post, board) {
  const m = /^\[PM seat\]\s+(.+?)\s+—\s+(.+)$/u.exec(String(post?.title ?? ''));
  if (!m) return null;
  const [, name, statusText] = m;
  const owner = board.split('/')[0];
  // `LANE@ACCOUNT`: the seat's mark is its account, and the rest reads as a bare post's name does.
  const named = seatTitleAccount(name);
  const read = named ? named.rest : name;
  const token = SEAT_TITLE_TOKEN.exec(read)?.[1] ?? read.split(/\s/)[0];
  const lane = token.replace(/#\d+$/, '');
  const seat = named ? named.mark : Number(/·\s*seat\s+(\d+)/.exec(read)?.[1] ?? /^repo:[A-Za-z0-9._-]+#(\d+)/.exec(read)?.[1] ?? 1);
  const at = /@\s*([A-Za-z0-9._/-]+)/.exec(read)?.[1] ?? null;
  const repo = lane.startsWith('repo:') ? `${owner}/${lane.slice(5)}` : at ? (at.includes('/') ? at : `${owner}/${at}`) : board;
  const mark = Object.keys(STATUS_BY_MARK).find((k) => statusText.startsWith(k)) ?? null;
  const status = mark ? STATUS_BY_MARK[mark] : 'unknown';
  let account = null;
  let routine = false;
  if (status === 'seated') {
    const word = /^🟢\s*([^\s·]+)/u.exec(statusText)?.[1] ?? '';
    if (lc(word) === 'routine') routine = true;
    else if (LOGIN_SHAPE.test(word) && !NOT_A_LOGIN.has(lc(word))) account = word;
    else account = assigneeLogins(post)[0] ?? null;
  }
  const project = projectOf(post.title) ?? projectOf(post.body);
  return { board, post: post.number, name, lane, seat, repo, status, mark, account, routine, project, wallNote: wallNoteOf(post.body), updatedAt: post.updated_at ?? null };
}

/**
 * The account named by 「由 X 账户的项目负责」, or null. A quoted occurrence (the
 * maintainer's order quoted as 「…「由XX账户的项目负责」」) and the XX placeholder
 * are not a holder. Pure.
 */
export function projectOf(text) {
  for (const m of String(text ?? '').matchAll(/(「?)由\s*(\S+?)\s*账户的项目负责/gu)) {
    if (m[1] || /^X+$/i.test(m[2])) continue;
    return m[2];
  }
  return null;
}

/** The seat's own usage-wall record: a line-initial `Wall:` / `撞墙:` line. Pure. */
export function wallNoteOf(body) {
  const m = /^[ \t]*(?:[-*][ \t]+)?(?:\*\*)?(?:Wall|撞墙)(?:\*\*)?[ \t]*[:：](?:\*\*)?[ \t]*(\S.*?)[ \t]*$/imu.exec(String(body ?? ''));
  return m ? m[1] : null;
}

/** The cards a pull says it closes, as `owner/name#n` keys. Pure. */
export function closingRefs(body, repo) {
  const out = new Set();
  const re = /\b(?:fix(?:e[sd])?|close[sd]?|resolve[sd]?)\s*:?\s+(?:([A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+))?#(\d+)\b/gi;
  for (const m of String(body ?? '').matchAll(re)) out.add(`${m[1] ?? repo}#${m[2]}`);
  return [...out];
}

/** Does this comment list carry a review verdict that lets the pull land? Pure. */
export function hasLandingVerdict(comments) {
  return (Array.isArray(comments) ? comments : []).some((c) => {
    const body = String(c?.body ?? '');
    if (seatRecordAccepts(body)) return true;
    return /^##[ \t]*Contract review\b/m.test(body) && /^[ \t]*(?:\*\*)?VERDICT:[ \t]*PASS\b/im.test(body);
  });
}

/**
 * Is this open `pm:epic` issue a delegated PARENT — sub-issues under it AND a `session_…` registration in its body?
 * Both halves of H45's `h45DelegationNodeSignals` (check-half-states), which the self-test holds this equal to; it is
 * not imported, so the relay (which imports `ROSTER_MARKER` from here) never loads the patrol. A child carries
 * `pm:epic` and a signature's session too, never sub-issues of its own. Pure.
 */
export const isEpicParent = (i) => Number(i?.sub_issues_summary?.total ?? 0) > 0 && isEpicRegistered(i);
/** H45's registration half alone: a `session_…` id in the body. Never a row on its own — every seat-filed child has one. Pure. */
const isEpicRegistered = (i) => /session_[A-Za-z0-9]{4,}/.test(String(i?.body ?? ''));
/**
 * The second condition for an epic row: a registered `pm:epic` issue that an open mailbox already names — a parent
 * delegated before its first sub-issue, whose PM opened `epic:#<n>#<k>` at seating. A child never has a mailbox named
 * after itself. `held` is that issue's seat → login map (`epicSeatsHeld`). Pure.
 */
export const isSeatedFreshEpic = (i, held) => held.size > 0 && isEpicRegistered(i);
/**
 * Epic `lane`'s seats holding an open mailbox, seat → login, matched by `seatKey`'s slug `epic-<n>-<k>` exactly as the
 * mailbox column matches — a `Mailbox-of:` line or a head-only `mailbox/<login>/epic-<n>-<k>` alike. A seat named
 * by its account (`epic:#<n>@<account>`) is matched the same way, by that key's own slug, and maps its mark. Pure.
 */
export function epicSeatsHeld(lane, mailboxes) {
  const stem = seatKey(lane).slug.replace(/1$/, '');
  return new Map(mailboxes.flatMap((m) => {
    const named = m.login ? seatKey(`${lane}@${m.login}`) : null;
    if (named && named.slug === m.slug) return [[`@${named.account}`, m.login]];
    const k = m.slug?.startsWith(stem) ? m.slug.slice(stem.length) : null;
    return k !== null && seatKey(`${lane}#${k}`)?.slug === m.slug ? [[Number(k), m.login]] : [];
  }));
}
const isEpicLane = (lane) => lane.startsWith(`${SEAT_EPIC_KIND}:`);

/**
 * The seat a body is signed by — its FIRST non-empty line, `readSignatureLine`'s reading — as `LANE#N` or
 * `LANE@account`, or null. Answered as readers compare it (`signedSeatId`): a retired number signed by the account
 * the table names for it is that account's seat, the key its renamed post's row is looked up by (`seatNameId`).
 */
export function signedSeatOf(body) {
  const signed = readSignatureLine(body);
  return signed ? signedSeatId(signed) : null;
}
/** A seat id's lane: everything before its mark, `#N` or `@account`. */
const laneOfSeatId = (id) => id.slice(0, Math.max(id.lastIndexOf('#'), id.lastIndexOf('@')));
/** Seat marks in row order: the numbered seats by number, then the seats named by an account, by name. */
const bySeatMark = (a, b) => (typeof a === typeof b ? (a < b ? -1 : a > b ? 1 : 0) : typeof a === 'number' ? -1 : 1);

/** The newest signed-comment time per seat, `LANE#N` → ISO, over every repo's `recentComments`. Pure. */
export function signedActivity(snapshot) {
  const out = new Map();
  for (const repo of Object.keys(snapshot?.repos ?? {})) {
    for (const c of snapshot.repos[repo]?.recentComments ?? []) {
      const seat = signedSeatOf(c?.body);
      const at = c?.updated_at ?? c?.created_at ?? null;
      if (seat !== null && at && !(out.get(seat) >= at)) out.set(seat, at);
    }
  }
  return out;
}

/**
 * The L2 seats' in-flight (`lanes/l2-review.md`; the lane word is the opener's — `l2-review`, old spelling `review`,
 * both read by `isL2ReviewLane`): `l2-review#N` / `review#N` → the open pulls whose CURRENT head a live
 * `Contract-review-claim:` signed by that seat holds (`readContractReviewClaim`, lapse by
 * `contractReviewClaimLapse` from the comment's own `created_at`), over every repo's
 * `recentComments` — the claim lapses in 2 h and the read starts `STALE_HOURS` back, so no
 * live claim is ever past the read. An expired claim, one on a moved head, one on a closed
 * pull or one signed by any other seat is nothing here. Pure.
 */
export function reviewClaims(snapshot, { now }) {
  const nowMs = Date.parse(now);
  const out = new Map();
  for (const repo of Object.keys(snapshot?.repos ?? {})) {
    const s = snapshot.repos[repo] ?? {};
    const heads = new Map((s.pulls ?? []).filter((p) => p.state !== 'closed' && p?.head?.sha).map((p) => [p.number, p.head.sha]));
    for (const c of s.recentComments ?? []) {
      const seat = signedSeatOf(c?.body);
      if (seat === null || !isL2ReviewLane(laneOfSeatId(seat))) continue;
      const number = Number(/\/issues\/(\d+)$/.exec(String(c?.issue_url ?? ''))?.[1]);
      const claim = readContractReviewClaim(c?.body);
      if (!heads.has(number) || claim.state !== 'read') continue;
      if (contractReviewClaimLapse(claim, { headSha: heads.get(number), now: nowMs, postedAt: Date.parse(c?.created_at ?? '') }) !== 'live') continue;
      out.set(seat, [...(out.get(seat) ?? []), ref(repo, number)]);
    }
  }
  return out;
}

/** Where the signed-comment read starts: `STALE_HOURS` before `now` — no older comment can lift a flag. Pure. */
export const activitySince = (now) => new Date(Date.parse(now) - STALE_HOURS * 3_600_000).toISOString().replace(/\.\d{3}Z$/, 'Z');

/** A seat row's mailbox slug — its seat id as the opener spells it in a ref — or null. Pure. */
const seatSlugOf = (row) => seatKey(seatIdOf(row.lane, row.seat))?.slug ?? null;
/**
 * Every slug a mailbox of this row's seat may carry: its own, and — for a seat named by its account — the slug of
 * each retired number the table names that account for, so a mailbox opened before the rename stays on its row.
 * Pure over the retired-number table.
 */
function seatSlugsOf(row) {
  const mark = seatMarkOf(row.lane, row.seat);
  const ids = [seatIdOf(row.lane, row.seat), seatIdOf(row.lane, mark)];
  if (typeof mark === 'string') for (const old of seatNumbersOf(row.lane, mark)) ids.push(`${old.lane}#${old.number}`);
  return [...new Set(ids.map((id) => seatKey(id)?.slug).filter(Boolean))];
}
/**
 * Whether a mailbox (`readMailboxes`'s row) is this seat row's. Per seat, never per account: its own slug whoever
 * opened it; a retired number's slug only while the opener is the row's own account — an earlier holder's mailbox
 * under that number is not the renamed seat's. Pure over the retired-number table.
 */
const rowReadsMailbox = (row, m) => m.slug !== null && (m.slug === seatSlugOf(row) || (seatSlugsOf(row).includes(m.slug) && lc(m.login) === lc(row.account)));

/** Every open `pm:mailbox` pull in the snapshot, with whose it is (`mailboxOwner`), ordered by ref. Pure. */
export function readMailboxes(snapshot) {
  const out = [];
  for (const repo of Object.keys(snapshot?.repos ?? {}).sort()) {
    for (const pr of snapshot.repos[repo]?.pulls ?? []) {
      const owner = pr?.state === 'closed' ? null : mailboxOwner(pr);
      if (owner !== null) out.push({ ref: ref(repo, pr.number), ...owner });
    }
  }
  return out.sort((a, b) => byRef(a.ref, b.ref));
}

/**
 * The mailboxes no seat row reads — flagged under the table, ⛔ never attributed: a legacy per-login mailbox
 * (it names no seat, and its login holds several), or a per-seat one whose seat no seat post carries. Pure.
 */
export function unassignedMailboxes(snapshot, rows) {
  return readMailboxes(snapshot)
    .filter((m) => !rows.some((row) => rowReadsMailbox(row, m)))
    .map((m) => ({ ...m, why: m.slug === null ? 'legacy per-login, names no seat' : `no seat post or epic parent carries this seat${Object.keys(snapshot?.unread ?? {}).length ? ' in the repositories read' : ''}` }));
}

// Which lane a card is on. A `repo:x` seat owns its repo's cards (and the post's own repo's cards labelled
// `repo:x`). ⛔ A `domain:x` seat row owns NO card: lanes are seats plus epics, the domain seats retired, and
// a card's `domain:*` label no longer decides who holds it — so the post still shows as a row, with empty
// card columns, until it is retitled or closed.
const cardLaneMatch = (card, row) => {
  if (row.lane.startsWith('repo:')) return card.repo === row.repo || (card.repo === row.board && card.labels.includes(row.lane));
  return false;
};
const ref = (repo, number) => ({ repo, number });
const keyOf = (r) => `${r.repo}#${r.number}`;
/** GitHub reads a repository's name in any case, so a typed `--repos` entry and a link's spelling may differ. */
const sameRepo = (a, b) => lc(a) === lc(b);
const byRef = (a, b) => (a.repo === b.repo ? a.number - b.number : a.repo < b.repo ? -1 : 1);

/**
 * snapshot = { repos: { 'owner/name': { seats, dispatched, rulings, pulls, comments: { '<n>': [...] }, recentComments } } }
 * → the roster rows, deterministically ordered (repo, lane, seat, post). Pure.
 */
export function buildRows(snapshot, { now }) {
  const nowMs = Date.parse(now);
  const repos = Object.keys(snapshot?.repos ?? {}).sort();
  const rows = [];
  const cards = [];
  const rulings = [];
  const pulls = [];
  const mailboxes = readMailboxes(snapshot);
  const signed = signedActivity(snapshot);
  const claimed = reviewClaims(snapshot, { now });
  const pullUpdatedAt = new Map(); // pull key → its updated_at, for the mailbox's share of last activity
  for (const repo of repos) {
    const s = snapshot.repos[repo] ?? {};
    for (const post of s.seats ?? []) {
      if (post.pull_request || !labelNames(post).includes('pm:seat')) continue;
      const seat = parseSeat(post, repo);
      if (seat) rows.push(seat);
    }
    for (const epic of s.epics ?? []) {
      if (epic.pull_request || epic.state === 'closed' || !labelNames(epic).includes('pm:epic')) continue;
      const lane = `${SEAT_EPIC_KIND}:#${epic.number}`;
      // Its seats are the ones holding a mailbox; none open ⇒ seat 1, unknown.
      const held = epicSeatsHeld(lane, mailboxes);
      if (!isEpicParent(epic) && !isSeatedFreshEpic(epic, held)) continue;
      for (const [seat, login] of held.size ? held : new Map([[1, null]])) {
        rows.push({ board: repo, post: epic.number, name: lane, lane, seat, repo, status: login ? 'seated' : 'unknown', mark: login ? '🟢' : null, account: login, routine: false, project: null, wallNote: null, updatedAt: epic.updated_at ?? null });
      }
    }
    const asCard = (i) => ({ repo, number: i.number, labels: labelNames(i), assignees: assigneeLogins(i).map(lc), updatedAt: i.updated_at ?? null });
    for (const i of s.dispatched ?? []) if (!i.pull_request && i.state !== 'closed') cards.push(asCard(i));
    for (const i of s.rulings ?? []) if (!i.pull_request && i.state !== 'closed') rulings.push(asCard(i));
    for (const p of s.pulls ?? []) {
      if (p.state === 'closed') continue;
      pulls.push({ repo, pr: p, comments: s.comments?.[String(p.number)] ?? [] });
      pullUpdatedAt.set(keyOf(ref(repo, p.number)), p.updated_at ?? null);
    }
  }
  rows.sort((a, b) => (a.repo !== b.repo ? (a.repo < b.repo ? -1 : 1) : a.lane !== b.lane ? (a.lane < b.lane ? -1 : 1) : a.seat !== b.seat ? bySeatMark(a.seat, b.seat) : a.post - b.post));

  const landing = new Map(); // card key → [pull refs]
  for (const { repo, pr, comments } of pulls) {
    // Every `pm:mailbox` pull is a mailbox, whosever it reads as, and ⛔ never counts as landing.
    if (mailboxOwner(pr) !== null || !String(pr?.head?.ref ?? '').startsWith(CARD_BRANCH_PREFIX) || !hasLandingVerdict(comments)) continue;
    for (const k of closingRefs(pr.body, repo)) landing.set(k, [...(landing.get(k) ?? []), ref(repo, pr.number)]);
  }
  const merging = new Map(); // card key → [pull refs carrying the awaiting-merge label]
  for (const { repo, pr } of pulls) {
    // The label IS the reading (a seat wrote it beside the approval request, SKILL.md 复核 ②): no verdict walk,
    // no head-prefix test. A mailbox pull never counts, whatever it carries.
    if (mailboxOwner(pr) !== null || !labelNames(pr).includes(GOVERNED_PR_AWAITING_MERGE_LABEL)) continue;
    for (const k of closingRefs(pr.body, repo)) merging.set(k, [...(merging.get(k) ?? []), ref(repo, pr.number)]);
  }

  const out = rows.map((row) => {
    const acct = lc(row.account);
    // An L2 seat's claims are signed per seat, so it never shares: its in-flight is the pulls its live claims hold.
    const claims = isL2ReviewLane(row.lane) ? (claimed.get(seatNameId(row.lane, row.seat)) ?? []).sort(byRef) : null;
    // One account on two seats of one lane: the cards cannot say which seat, so the lowest seat shows them once.
    const first = row.account && claims === null ? rows.find((r) => r.repo === row.repo && r.lane === row.lane && lc(r.account) === acct) : row;
    const sharesWith = first !== row ? first.seat : null;
    const inFlight = row.account && sharesWith === null && claims === null ? cards.filter((c) => cardLaneMatch(c, row) && c.assignees.includes(acct)) : [];
    const awaitingLanding = inFlight.flatMap((c) => landing.get(keyOf(c)) ?? []);
    const awaitingMerge = inFlight.flatMap((c) => merging.get(keyOf(c)) ?? []);
    const mailbox = mailboxes.filter((m) => rowReadsMailbox(row, m)).map((m) => m.ref);
    // The seat's own traces: a seat sharing its lane's account with a lower seat has no in-flight cards of its own.
    const times = [row.updatedAt, ...inFlight.map((c) => c.updatedAt), ...(claims ?? []).map((m) => pullUpdatedAt.get(keyOf(m))), ...mailbox.map((m) => pullUpdatedAt.get(keyOf(m))), signed.get(seatNameId(row.lane, row.seat))].filter(Boolean).sort();
    const lastActivity = times.at(-1) ?? null;
    // A `repo:x` seat works in its own repository: where that was not read, an empty cell is not a zero and no trace is no wall.
    const cardsUnread = row.lane.startsWith('repo:') && !repos.some((r) => sameRepo(r, row.repo));
    const ageHours = lastActivity && Number.isFinite(nowMs) ? (nowMs - Date.parse(lastActivity)) / 3_600_000 : null;
    return {
      ...row,
      sharesWith,
      inFlight: claims ?? inFlight.map((c) => ref(c.repo, c.number)).sort(byRef),
      awaitingRuling: [],
      awaitingLanding: awaitingLanding.sort(byRef),
      awaitingMerge: awaitingMerge.sort(byRef),
      lastActivity,
      suspectedWall: row.status === 'seated' && !cardsUnread && !isEpicLane(row.lane) && row.wallNote === null && ageHours !== null && ageHours > STALE_HOURS,
      mailbox,
      cardsUnread,
    };
  });

  // A ruling card sits on one row: the lane seat its assignee holds, else the lane's lowest seated seat, else its lowest.
  for (const card of rulings) {
    const lane = out.filter((r) => cardLaneMatch(card, r));
    if (!lane.length) continue;
    const holder = lane.find((r) => r.account && r.sharesWith === null && card.assignees.includes(lc(r.account))) ?? lane.find((r) => r.status === 'seated') ?? lane[0];
    holder.awaitingRuling.push(ref(card.repo, card.number));
  }
  for (const r of out) r.awaitingRuling.sort(byRef);
  return out.map(({ updatedAt, ...r }) => r);
}

const shortRef = (r) => `${r.repo.split('/')[1]}#${r.number}`;
const cell = (s) => String(s).replace(/\|/g, '\\|').replace(/\n/g, ' ');
const refs = (list) => (list.length ? list.map(shortRef).join(' ') : '—');
const NOT_READ = 'not read';
/** A card cell: its refs; where the seat's own repository was not read, never a bare `—`. */
const cardRefs = (r, list) => (r.cardsUnread ? [...list.map(shortRef), NOT_READ].join(' ') : refs(list));

/** An age in hours as the roster prints it: `<1h`, `Nh` under two days, else `Nd`. Pure. */
const relAge = (h) => (h < 1 ? '<1h' : h < 48 ? `${Math.floor(h)}h` : `${Math.floor(h / 24)}d`);

function age(iso, now) {
  if (!iso) return '—';
  return `${iso.slice(0, 16).replace('T', ' ')}Z (${relAge((Date.parse(now) - Date.parse(iso)) / 3_600_000)})`;
}

/**
 * The maintainer's inbox in its two halves, every repo in — counted APART and never summed (maintainer ruling:
 * 「同意 pm:awaiting-merge」). Decision cards are open `needs-user-decision` ISSUES (a pull carrying that label is the
 * retired shape and counts nowhere); awaiting-merge pulls are every open pull carrying `pm:awaiting-merge`, exactly
 * the filter the maintainer opens — the column above is the per-seat attribution of the same pulls. Pure.
 */
export function inboxTotals(snapshot) {
  let decisionCards = 0;
  let awaitingMergePulls = 0;
  for (const s of Object.values(snapshot?.repos ?? {})) {
    for (const i of s.rulings ?? []) if (!i.pull_request && i.state !== 'closed') decisionCards++;
    for (const p of s.pulls ?? []) if (p.state !== 'closed' && labelNames(p).includes(GOVERNED_PR_AWAITING_MERGE_LABEL)) awaitingMergePulls++;
  }
  return { decisionCards, awaitingMergePulls };
}

/** The reads made for `repos`, in the order made — the footer's provenance. Pure. */
export function readsFor(repos) {
  return repos.flatMap((r) => [
    `GET /repos/${r}/issues?state=open&labels=pm:seat`,
    `GET /repos/${r}/issues?state=open&labels=pm:epic`,
    `GET /repos/${r}/issues?state=open&labels=pm:dispatched`,
    `GET /repos/${r}/issues?state=open&labels=needs-user-decision`,
    `GET /repos/${r}/pulls?state=open`,
    `GET /repos/${r}/issues/comments?since=(now − ${STALE_HOURS} h), each read for its first-line seat signature and, signed l2-review@ACCOUNT (a retired l2-review#N or review#N read as its account's seat), for a live Contract-review-claim`,
    `GET /repos/${r}/issues/{n}/comments for each claude/ pull closing an in-flight card (${LEDGER_EXCLUSION} excluded)`,
  ]);
}

/** The mark of a row carried over from an earlier body, in its first cell: the row is that run's reading, not this one's. */
export const KEPT_ROW_MARK = '⚠️ not read since';
/** One table row: its first cell, and the post its seat cell links — whose board says which repository the row was read from. */
const ROW_SHAPE = /^\| ([^|]*?) \| (?:[^|\\]|\\.)* \| \[[^\]|]*\]\(https:\/\/github\.com\/([\w.-]+\/[\w.-]+)\/issues\/\d+\) \|/u;

/**
 * The rows of `oldBody` that a run which read `readRepos` keeps: those whose post lives in none of them. Each is
 * `{ repo, line }`, the line as it stood but for `KEPT_ROW_MARK` and the time of the run that read it, in the old
 * order; a row already marked keeps its older time. Pure.
 */
export function keptRows(oldBody, readRepos) {
  const text = String(oldBody ?? '');
  const at = /^Generated (\S+) by /mu.exec(text)?.[1] ?? 'an earlier run';
  return text.split(/\r?\n/).flatMap((line) => {
    const m = ROW_SHAPE.exec(line);
    if (!m || readRepos.some((r) => sameRepo(r, m[2]))) return [];
    return [{ repo: m[2], line: m[1].includes(KEPT_ROW_MARK) ? line : `| ${m[1]} ${KEPT_ROW_MARK} ${at}${line.slice(2 + m[1].length)}` }];
  });
}

/**
 * The repositories a table does not hold a fresh reading of, each with its reason and the number of rows kept:
 * every repository that did not answer, and every one a kept row comes from. Pure.
 */
export function gapsOf(snapshot, kept = []) {
  const unread = snapshot?.unread ?? {};
  const repos = Object.keys(unread);
  for (const { repo } of kept) if (!repos.some((r) => sameRepo(r, repo))) repos.push(repo);
  return repos.map((repo) => ({ repo, why: unread[repo] ?? 'not asked for by `--repos`', kept: kept.filter((k) => sameRepo(k.repo, repo)).length }));
}

/** One line on the repositories not read. Under `--write` (`kept` given) it says what stands of each. Pure. */
const gapText = (gaps, { writing }) =>
  gaps.map((g) => `${g.repo} (${cell(g.why)}${writing ? `; ${g.kept ? `${g.kept} earlier row(s) kept as they were` : 'no earlier row to keep'}` : ''})`).join(' · ');

/**
 * The roster body, markdown; `unassigned` is `unassignedMailboxes`' list. `gaps` is `gapsOf`'s list; `kept` is
 * `keptRows`' list under `--write`, or null for a table that is only printed. `reposGiven` false keeps `--repos` out
 * of the command the footer names: repeated with it, a run would write the private repositories it left out. Pure.
 */
export function renderBody(rows, { now, repos, session = null, unassigned = [], inboxes = null, gaps = [], kept = null, reposGiven = true }) {
  const lines = [
    ROSTER_MARKER,
    '# 车队总表 — fleet roster',
    '',
    'A generated view of the seat posts (`pm:seat`), the `pm:*` labels, assignees and open pulls — **never a second tracker**: the cards and seat posts are the record, and the next run overwrites this body.',
    '',
    '| repo | lane | seat | account | in flight | awaiting ruling | awaiting merge | awaiting landing | wall note | last activity | mailbox PR |',
    '|:--|:--|:-:|:--|:--|:--|:--|:--|:--|:--|:--|',
  ];
  for (const r of rows) {
    const who = r.routine ? 'Routine' : r.account ? `\`${r.account}\`` : '—';
    const account = `${r.mark ?? '?'} ${who}${r.project ? ` · 由 ${r.project} 账户的项目负责` : ''}`;
    const wall = r.wallNote ?? (r.suspectedWall ? `⚠️ ${SUSPECTED_WALL}` : '—');
    // A seat named by an account prints its mark in a code span: a loose `@login` in an issue body is a mention.
    const mark = (seat) => (typeof seat === 'string' ? `\`${seat}\`` : seat);
    const inFlight = r.sharesWith !== null ? `= seat ${mark(r.sharesWith)}` : cardRefs(r, r.inFlight);
    lines.push(
      `| ${r.repo.split('/')[1]} | ${cell(r.lane)} | [${mark(r.seat)}](https://github.com/${r.board}/issues/${r.post}) | ${cell(account)} | ${inFlight} | ${cardRefs(r, r.awaitingRuling)} | ${cardRefs(r, r.awaitingMerge)} | ${cardRefs(r, r.awaitingLanding)} | ${cell(wall)} | ${age(r.lastActivity, now)} | ${refs(r.mailbox)} |`,
    );
  }
  const seated = rows.filter((r) => r.status === 'seated');
  lines.push(
    ...(kept ?? []).map((k) => k.line),
    '',
    ...(gaps.length
      ? [
          `⚠️ Not read by this run: ${gapText(gaps, { writing: kept !== null })}. ${kept?.length ? `A row marked \`${KEPT_ROW_MARK}\` is the reading of the run at that time, its ages too. ` : ''}Every count below is over the repositories that were read.`,
          '',
        ]
      : []),
    `${rows.length} seat rows (${rows.filter((r) => isEpicLane(r.lane)).length} epic) · ${seated.length} seated · ${rows.filter((r) => r.suspectedWall).length} ${SUSPECTED_WALL} (seated, no \`Wall:\` line, last activity older than ${STALE_HOURS} h).`,
    ...(inboxes
      ? ['', `决策卡 ${inboxes.decisionCards} · 待您审合 PR ${inboxes.awaitingMergePulls} — the maintainer's inbox in its two halves, every repo ${gaps.length ? 'read' : 'in'}: open \`needs-user-decision\` issues (a letter owed) and open \`pm:awaiting-merge\` pulls (a review and a click owed), never summed.`]
      : []),
    ...(unassigned.length
      ? ['', `⚠️ ${unassigned.length} mailbox PR(s) on no seat row — never attributed to an account's seats; close a legacy one and open one per seat: ${unassigned.map((m) => `${shortRef(m.ref)} (${[m.seat ?? m.slug, m.login].filter(Boolean).join(' · ') || 'no owner'}: ${m.why})`).join(' · ')}.`]
      : []),
    '',
    `Generated ${now} by \`node scripts/pm/fleet-roster.mjs${reposGiven ? ` --repos ${repos.join(',')}` : ''}\` from:`,
    ...readsFor(repos.filter((r) => !gaps.some((g) => g.repo === r))).map((q) => `- \`${q}\``),
  );
  return lines.join('\n') + bodyFooter(session);
}

/** The footer in the form an issue BODY keeps: session-URL when the session is known. */
export function bodyFooter(session) {
  const id = typeof session === 'string' && SESSION_SHAPE.test(session) ? session.replace(/^cse_/, 'session_') : null;
  return `\n\n---\n_Generated by [Claude Code](https://claude.ai/code${id ? `/${id}` : ''})_`;
}

/** Why issue `n` may not be overwritten as the roster, or null when it may. Pure. */
export function writeRefusal(issue, n) {
  if (!issue || typeof issue !== 'object') return `#${n} could not be read`;
  if (issue.pull_request) return `#${n} is a pull request, not the roster issue`;
  if (issue.state !== 'open') return `#${n} is ${issue.state}, not open`;
  if (!labelNames(issue).includes(ROSTER_LABEL)) return `#${n} is not labelled \`${ROSTER_LABEL}\``;
  const body = String(issue.body ?? '').trim();
  if (body && !body.startsWith(ROSTER_MARKER)) return `#${n}'s body does not open with the roster marker — it is not a roster this script wrote`;
  return null;
}

export function planWrite({ board, issue, body }) {
  const actions = [{ op: 'issue_patch', issue, body }];
  return { board, issue, actions, errors: validateStroke(board, actions) };
}

// ---------------------------------------------------------------------------
// `--health` — the round report's five health indicators (read-only)
// ---------------------------------------------------------------------------

/** Where the five indicators and their reading are written, and the phrases this mode is built from (self-test pins each). */
export const HEALTH_RULE_FILES = Object.freeze({
  '.claude/skills/pm-dispatch/references/seat-lifecycle.md': [
    '健康指标五个:可派发库存(open `pm:queue` 未认领及趋势);决策箱:决策卡 N·待您审合 PR M',
    'M = open `pm:awaiting-merge` PR,两数 ⛔ 不合计;决策卡点名有开放下游者(`Blocked-by:` 反查现算)',
    'finding 数与中位年龄:裸标签数即未定级数,hold 已换标不在内',
    '裸卡数与中位年龄:sweep 析取①,未定级数另计析取④;老化 = 首触欠账',
    '发版阻塞 = 窗内主仓、cloud open `priority:p0` 之和,归零 = 两张板都空;总 open 数刻意不计',
    '`fleet-roster.mjs --health`',
  ],
  '.claude/skills/pm-dispatch/references/dispatch-runbook.md': [
    '之三,健康指标 = 逐标签 `perPage: 1` 只读 `totalCount`',
    '裸卡数例外:标签缺席无计数可读,取本轮析取①的枚举,⛔ 不另发查询',
    '每条枚举比对返回数与 `totalCount`',
    '`fleet-roster.mjs --health`',
  ],
  // The release list's definition: the two producers, the two queries and the zero condition `RELEASE_BOARD_REPOS` encodes.
  '.claude/skills/pm-dispatch/references/seat-post-protocol.md': ['主仓归总监席,cloud 归其整仓座位', '两仓两条查询 `label:priority:p0 is:open`', '归零 = 可发版指两张板都空'],
});

/** The two release boards 发版阻塞 sums — the main repo and cloud, as both rule files name them. `--repos` never changes this set. */
export const RELEASE_BOARD_REPOS = Object.freeze(['objectstack-ai/objectstack', 'objectstack-ai/cloud']);

export const QUEUE_LABEL = 'pm:queue';
export const FINDING_LABEL = 'finding';
export const P0_LABEL = 'priority:p0';
export const BLOCKED_LABEL = 'pm:blocked';
const hasLabel = (i, name) => labelNames(i).map(lc).includes(name);

/**
 * Each label count's platform reading (`GET /search/issues?q=repo:R <q>&per_page=1` → `total_count`, runbook 之三)
 * beside the walk predicate it is checked against. `open` is the sweep's own count, listed so the fixture answers it.
 */
export const HEALTH_COUNTS = Object.freeze({
  queue: { q: `is:issue is:open label:${QUEUE_LABEL} no:assignee`, of: (i) => hasLabel(i, QUEUE_LABEL) && assigneeLogins(i).length === 0 },
  decision: { q: `is:issue is:open label:${DECISION_INBOX_LABEL}`, of: (i) => hasLabel(i, DECISION_INBOX_LABEL) },
  finding: { q: `is:issue is:open label:${FINDING_LABEL}`, of: (i) => hasLabel(i, FINDING_LABEL) },
  p0: { q: `is:issue is:open label:${P0_LABEL}`, of: (i) => hasLabel(i, P0_LABEL) },
});
export const OPEN_ISSUES_QUERY = 'is:issue is:open';
export const AWAITING_MERGE_QUERY = `is:pr is:open label:${GOVERNED_PR_AWAITING_MERGE_LABEL}`;
export const searchPath = (repo, q, perPage = 1) => `/search/issues?q=${encodeURIComponent(`repo:${repo} ${q}`)}&per_page=${perPage}`;

/** The legs `--health` cannot read, printed under every run so an absent leg never reads as clean. */
export const HEALTH_UNREAD_LEGS = Object.freeze([
  "the inventory's trend (可派发库存 …及趋势) — a trend needs an earlier reading of the same count and none is durable: the roster body carries the inbox line only and the round report lives in the chat channel; compare with the previous round's line by hand",
  "the release window (窗内) — the rule names no machine reading of it; every open p0 counts, main-red anchors included, as the maintainer's own query lists them",
  "a `Blocked-by:` line in a comment of a card that is not `pm:blocked` — the body line is read on every open card, the thread only on `pm:blocked` cards",
  'a downstream card in a repository outside `--repos` — the reverse read sees only the repos read',
]);

/** The median of a list of numbers, or null for an empty one. Pure. */
export function median(nums) {
  const s = [...nums].sort((a, b) => a - b);
  if (!s.length) return null;
  const mid = s.length >> 1;
  return s.length % 2 ? s[mid] : (s[mid - 1] + s[mid]) / 2;
}
const ageHours = (i, nowMs) => (nowMs - Date.parse(i?.created_at ?? '')) / 3_600_000;
const medianAge = (list, nowMs) => median(list.map((i) => ageHours(i, nowMs)).filter(Number.isFinite));
const shortRepo = (r) => r.split('/')[1];

/**
 * The five indicators from the per-repo readings (`readHealthRepo`'s shape, or `{ repo, unreadable }`). Pure.
 * Every gap a reading carries, and every repo that did not answer, is a gap of the whole run. `boards` carries
 * `readReleaseBoard`'s answer for each release board outside `readings`; a board in neither is a gap, never a zero.
 */
export function judgeHealth(readings, { nowMs, boards = [] }) {
  const read = readings.filter((r) => !r.unreadable);
  const gaps = [
    ...readings.filter((r) => r.unreadable).map((r) => `${r.repo} could not be read — ${r.unreadable}`),
    ...read.flatMap((r) => r.gaps.map((g) => `${r.repo}: ${g}`)),
  ];
  const perRepo = (fn) => read.map((r) => ({ repo: r.repo, n: fn(r) }));
  const total = (list) => list.reduce((a, b) => a + b.n, 0);
  const inbox = inboxTotals({ repos: Object.fromEntries(read.map((r) => [r.repo, { rulings: r.counts.decision.walk, pulls: r.pulls }])) });
  const decision = new Map(read.flatMap((r) => r.counts.decision.walk.map((i) => [`${r.repo}#${i.number}`, []])));
  for (const r of read) {
    for (const i of r.rows) {
      for (const t of blockerTargetsFor(i, r.comments.get(i.number), r.repo)) if (decision.has(t.key)) decision.get(t.key).push(`${r.repo}#${i.number}`);
    }
  }
  const findings = read.flatMap((r) => r.counts.finding.walk);
  const bare = read.flatMap((r) => r.sweep.found[1]);
  const queue = perRepo((r) => r.counts.queue.walk.length);
  const p0 = RELEASE_BOARD_REPOS.map((repo) => {
    const walked = readings.find((r) => r.repo === repo);
    if (walked) return walked.unreadable ? { repo, n: null, via: 'walk' } : { repo, n: walked.counts.p0.walk.length, via: 'walk' };
    const b = boards.find((x) => x.repo === repo);
    if (typeof b?.n === 'number') return { repo, n: b.n, via: 'count' };
    gaps.push(`${repo} (release board): ${b?.unreadable ?? `open ${P0_LABEL} was not read`}`);
    return { repo, n: null, via: 'count' };
  });
  return {
    repos: readings.map((r) => r.repo),
    walks: readings.map((r) => (r.unreadable ? { repo: r.repo, unreadable: r.unreadable } : { repo: r.repo, enumerated: r.sweep.enumerated, pages: r.sweep.pages, totalCount: r.sweep.totalCount })),
    inventory: { total: total(queue), perRepo: queue, trend: null },
    inbox: { decisionCards: inbox.decisionCards, awaitingMergePulls: inbox.awaitingMergePulls, downstream: [...decision].filter(([, deps]) => deps.length).map(([card, dependents]) => ({ card, dependents })) },
    findings: { total: findings.length, medianAgeHours: medianAge(findings, nowMs), perRepo: perRepo((r) => r.counts.finding.walk.length) },
    bare: { total: bare.length, medianAgeHours: medianAge(bare, nowMs), ungraded: read.reduce((a, r) => a + r.sweep.found[4].length, 0), perRepo: perRepo((r) => r.sweep.found[1].length), cards: read.flatMap((r) => r.sweep.found[1].map((i) => `${r.repo}#${i.number}`)) },
    releaseBlockers: { total: total(p0), perRepo: p0 },
    gaps,
    complete: gaps.length === 0,
    unanswered: read.length === 0,
  };
}

/** The exit `--health` answers for a judged report. Pure. */
export const healthExit = (h) => (h.unanswered ? EXIT_PREREQUISITE : h.complete ? EXIT_OK : EXIT_INCOMPLETE);

/** The text `--health` prints: a header, one line per indicator, the unread legs, the verdict. Pure. */
export function renderHealth(h, { now }) {
  const split = (list) => list.map((x) => `${shortRepo(x.repo)} ${x.n ?? 'UNREAD'}${x.via === 'count' && x.n !== null ? ' (platform count alone: outside --repos)' : ''}`).join(' · ');
  const ageOf = (hrs) => (hrs === null ? 'no card' : relAge(hrs));
  const ref = (key) => key.replace(/^[^/]+\//, '');
  // An INCOMPLETE run marks every indicator line, so a line copied out of it never reads clean; a run no repository
  // answered prints no indicator at all (no `0 ()`, no "every board read is empty").
  const mark = h.complete ? '' : ' ⛔ INCOMPLETE run — not a clean reading (gaps below)';
  const indicators = [
    `1 可派发库存 — open ${QUEUE_LABEL}, no assignee: ${h.inventory.total} (${split(h.inventory.perRepo)}) · trend unread (named below)`,
    `2 决策箱 — 决策卡 ${h.inbox.decisionCards} · 待您审合 PR ${h.inbox.awaitingMergePulls} (two inboxes, never summed) · decision cards an open card names on a Blocked-by: line (reverse read, now): ${h.inbox.downstream.length} of ${h.inbox.decisionCards}${h.inbox.downstream.length ? ` — ${h.inbox.downstream.map((d) => `${ref(d.card)} ← ${d.dependents.map(ref).join(', ')}`).join('; ')}` : ''}`,
    `3 finding — ${h.findings.total} open (the bare label is the ungraded count; a held card has changed label), median age ${ageOf(h.findings.medianAgeHours)} (${split(h.findings.perRepo)})`,
    `4 裸卡 — ${h.bare.total} bare (${split(h.bare.perRepo)}; first-touch-sweep ①, off the sweep's own walk), median age ${ageOf(h.bare.medianAgeHours)} = first-touch debt · ungraded (④) ${h.bare.ungraded}`,
    `5 发版阻塞 — open ${P0_LABEL} issues summed over the two release boards, the main repo and cloud: ${h.releaseBlockers.total} (${split(h.releaseBlockers.perRepo)}); zero means both boards are empty · the total open count is deliberately not an indicator`,
  ];
  const lines = [
    `fleet-roster --health — read ${now} · repos ${h.repos.join(', ')} · read-only, nothing written`,
    `walk: ${h.walks.map((w) => (w.unreadable ? `${w.repo} UNREAD` : `${w.repo} ${w.enumerated} open issue(s) over ${w.pages} page(s) · the platform counts ${w.totalCount}`)).join(' · ')}`,
    ...(h.unanswered ? ['no indicator printed: no repository answered'] : indicators.map((l) => l + mark)),
    'Not read by this reader — the seat reads these itself:',
    ...HEALTH_UNREAD_LEGS.map((l) => `  · ${l}`),
    h.unanswered
      ? `fleet-roster --health CAN'T READ — no repository answered: ${h.gaps.join('; ')}. ⛔ No indicator was read.`
      : h.complete
        ? 'fleet-roster --health COMPLETE — five indicators, every count checked against the platform\'s.'
        : `fleet-roster --health INCOMPLETE — ${h.gaps.length} gap(s): ${h.gaps.join('; ')}. ⛔ Not a clean reading: re-run when the reads answer.`,
  ];
  return lines.join('\n');
}

/** `--health --json`'s object. Pure. */
export function healthJson(h, { now }) {
  return { now, ...h, unreadLegs: HEALTH_UNREAD_LEGS, exit: healthExit(h) };
}

/**
 * One repo's health reading through `get` (`{ ok, value | error }`). The sweep (`first-touch-sweep.mjs`, imported
 * lazily so the relay that imports `ROSTER_MARKER` loads nothing new) walks the open issues; its reader keeps the rows
 * it walked, so every indicator comes off that one walk. `sweepFn` is injected by the self-test only.
 */
export async function readHealthRepo(repo, { get, nowMs, sweepFn = null }) {
  const sweep = sweepFn ?? (await import('./first-touch-sweep.mjs')).sweep;
  const gaps = [];
  const rows = [];
  let lastError = null;
  const walkPrefix = `/repos/${repo}/issues?`;
  const sweepGet = (path) => {
    const r = get(path);
    if (!r.ok) {
      lastError = r.error;
      return { status: 0, json: null };
    }
    if (path.startsWith(walkPrefix) && Array.isArray(r.value)) rows.push(...r.value.filter((x) => !x?.pull_request));
    return { status: 200, json: r.value };
  };
  const sw = await sweep({ repo, nowMs, get: sweepGet });
  if (sw.prerequisite) return { repo, unreadable: `${sw.prerequisite}${lastError ? ` (${lastError})` : ''}` };
  if (!sw.complete) gaps.push(`the walk is not whole — ${sw.why.join('; ')}`);
  if (rows.length !== sw.enumerated) gaps.push(`the sweep enumerated ${sw.enumerated} open issue(s) and this reader kept ${rows.length} of its walk, so no indicator is read off it`);
  const counts = {};
  for (const [key, { q, of }] of Object.entries(HEALTH_COUNTS)) {
    const walk = rows.filter(of);
    const t = get(searchPath(repo, q));
    if (!t.ok || typeof t.value?.total_count !== 'number') gaps.push(`${key}: the platform count did not answer (${t.ok ? 'no total_count' : t.error})`);
    else if (t.value.incomplete_results === true) gaps.push(`${key}: the platform count answered incomplete_results`);
    else if (t.value.total_count !== walk.length) gaps.push(`${key}: the walk holds ${walk.length} and the platform counts ${t.value.total_count}`);
    counts[key] = { walk };
  }
  let pulls = [];
  const m = get(searchPath(repo, AWAITING_MERGE_QUERY, PER_PAGE));
  if (!m.ok || !Array.isArray(m.value?.items)) gaps.push(`awaiting-merge pulls did not answer (${m.ok ? 'no items' : m.error})`);
  else {
    pulls = m.value.items;
    if (m.value.incomplete_results === true) gaps.push('awaiting-merge pulls: the platform listing answered incomplete_results');
    else if (pulls.length !== m.value.total_count) gaps.push(`awaiting-merge pulls: listed ${pulls.length} and the platform counts ${m.value.total_count}`);
  }
  const comments = new Map();
  for (const i of rows.filter((x) => hasLabel(x, BLOCKED_LABEL))) {
    const r = readAllPages(`/repos/${repo}/issues/${i.number}/comments`, { get });
    if (!r.ok) gaps.push(`#${i.number}'s thread could not be read (${r.error}), so its comment-borne Blocked-by: lines are unread`);
    else comments.set(i.number, r.value.map((c) => String(c?.body ?? '')));
  }
  return { repo, rows, sweep: sw, counts, pulls, comments, gaps };
}

/**
 * The `get` a `--fixture`'s `health` section answers, path for path as the live reads ask. `health.repos[R]` is
 * `{ issues, pulls, comments: { n: [bodies] | null }, totals: { open|queue|decision|finding|p0|merge: n } }`, or
 * `null` (unreadable: HTTP 403). A search total defaults to the walk predicate's count; `totals` sets the platform's.
 */
export function healthFixtureGet(health) {
  return (path) => {
    const [bare, query = ''] = path.split('?');
    const params = new URLSearchParams(query);
    const page = Number(params.get('page') ?? 1);
    const slice = (list) => list.slice((page - 1) * PER_PAGE, page * PER_PAGE);
    const repoOf = (r) => (Object.hasOwn(health?.repos ?? {}, r) ? health.repos[r] : undefined);
    let m = /^\/repos\/([^/]+\/[^/]+)\/issues$/.exec(bare);
    if (m) {
      const s = repoOf(m[1]);
      return s ? { ok: true, value: slice(s.issues ?? []) } : { ok: false, error: s === null ? 'HTTP 403' : 'HTTP 404' };
    }
    if ((m = /^\/repos\/([^/]+\/[^/]+)\/issues\/(\d+)\/comments$/.exec(bare))) {
      const s = repoOf(m[1]);
      const bodies = s?.comments?.[m[2]];
      if (!s || bodies === null) return { ok: false, error: 'HTTP 502' };
      return { ok: true, value: slice((bodies ?? []).map((body) => ({ body }))) };
    }
    if (bare === '/search/issues') {
      const q = /^repo:(\S+) (.*)$/.exec(params.get('q') ?? '');
      const s = q ? repoOf(q[1]) : undefined;
      if (!s) return { ok: false, error: s === null ? 'HTTP 403' : 'HTTP 422' };
      const issues = s.issues ?? [];
      if (q[2] === AWAITING_MERGE_QUERY) {
        const items = (s.pulls ?? []).filter((p) => hasLabel(p, GOVERNED_PR_AWAITING_MERGE_LABEL));
        return { ok: true, value: { total_count: s.totals?.merge ?? items.length, incomplete_results: false, items } };
      }
      if (q[2] === OPEN_ISSUES_QUERY) return { ok: true, value: { total_count: s.totals?.open ?? issues.length, incomplete_results: false, items: [] } };
      const key = Object.keys(HEALTH_COUNTS).find((k) => HEALTH_COUNTS[k].q === q[2]);
      if (!key) return { ok: false, error: 'HTTP 422' };
      return { ok: true, value: { total_count: s.totals?.[key] ?? issues.filter(HEALTH_COUNTS[key].of).length, incomplete_results: false, items: [] } };
    }
    return { ok: false, error: `HTTP 404 (${bare})` };
  };
}

/**
 * Live search reads spaced `SEARCH_SPACING_MS` apart: the search API's secondary rate limit was measured firing on a
 * second repo's counts read back to back, and again with the spacing on a shared token. A search the platform refuses
 * for that limit is waited `SECONDARY_LIMIT_WAIT_MS` and read ONCE more; a count still refused is a named gap, never
 * retried into a number.
 */
export const SEARCH_SPACING_MS = 2500;
export const SECONDARY_LIMIT_WAIT_MS = 60_000;
export function pacedSearch(get, sleep) {
  let last = -Infinity;
  const spaced = (path) => {
    const wait = last + SEARCH_SPACING_MS - Date.now();
    if (wait > 0) sleep(wait);
    last = Date.now();
    return get(path);
  };
  return (path) => {
    if (!path.startsWith('/search/')) return get(path);
    const r = spaced(path);
    if (r.ok || !/secondary rate limit/i.test(String(r.error))) return r;
    sleep(SECONDARY_LIMIT_WAIT_MS);
    return spaced(path);
  };
}
const sleepMs = (ms) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);

/**
 * A release board outside `--repos`: its open `priority:p0` count as the platform answers it (runbook 之三,
 * `per_page=1` → `total_count`), `{ repo, n }`, or `{ repo, unreadable }` naming why. No walk is made for it.
 */
export function readReleaseBoard(repo, { get }) {
  const t = get(searchPath(repo, HEALTH_COUNTS.p0.q));
  if (!t.ok || typeof t.value?.total_count !== 'number') return { repo, unreadable: `the platform count of open ${P0_LABEL} did not answer (${t.ok ? 'no total_count' : t.error})` };
  if (t.value.incomplete_results === true) return { repo, unreadable: `the platform count of open ${P0_LABEL} answered incomplete_results` };
  return { repo, n: t.value.total_count };
}

/** Read every repo, then each release board outside them, and judge: the whole `--health` run as data. */
export async function readHealth(repos, { get, nowMs, sweepFn = null }) {
  const readings = [];
  for (const repo of repos) readings.push(await readHealthRepo(repo, { get, nowMs, sweepFn }));
  const boards = RELEASE_BOARD_REPOS.filter((b) => !repos.includes(b)).map((b) => readReleaseBoard(b, { get }));
  return judgeHealth(readings, { nowMs, boards });
}

// ---------------------------------------------------------------------------
// The live edges — `gh api` reads (paged by `gh-pages.mjs`), the relay
// ---------------------------------------------------------------------------

/** Why a read failed, short enough for a public issue body: its HTTP status, else the first line, cut. Pure. */
const shortReason = (error) => /\bHTTP \d{3}\b/.exec(String(error))?.[0] ?? String(error).split('\n')[0].slice(0, 120);

/**
 * Read every repo into the snapshot shape `buildRows` takes. A repository with a failed read is left out of
 * `snapshot.repos` whole, whatever it answered before, and `snapshot.unread` holds why: a part of its rows would read
 * as all of them. With `publicOnly` a repository is read only if its own answer says that it is not private. `get` is
 * injected by the self-test only.
 */
export function readLive(repos, { since, get = ghApi, publicOnly = false }) {
  const need = (path) => {
    const r = readAllPages(path, { get });
    if (!r.ok) throw new Error(shortReason(r.error));
    return r.value;
  };
  const snapshot = { repos: {}, unread: {} };
  const orUnread = (repo, read) => {
    try {
      read();
    } catch (e) {
      delete snapshot.repos[repo];
      snapshot.unread[repo] = e.message;
    }
  };
  for (const repo of repos) {
    orUnread(repo, () => {
      if (publicOnly) {
        const own = get(`/repos/${repo}`);
        if (!own.ok) throw new Error(shortReason(own.error));
        if (own.value?.private === true) throw new Error('private: name it in `--repos` to write its rows');
        if (own.value?.private !== false) throw new Error('its answer does not say whether it is private');
      }
      snapshot.repos[repo] = {
        seats: need(`/repos/${repo}/issues?state=open&labels=${encodeURIComponent('pm:seat')}&per_page=100`),
        epics: need(`/repos/${repo}/issues?state=open&labels=${encodeURIComponent('pm:epic')}&per_page=100`),
        dispatched: need(`/repos/${repo}/issues?state=open&labels=${encodeURIComponent('pm:dispatched')}&per_page=100`),
        rulings: need(`/repos/${repo}/issues?state=open&labels=needs-user-decision&per_page=100`),
        pulls: need(`/repos/${repo}/pulls?state=open&per_page=100`),
        comments: {},
        recentComments: need(`/repos/${repo}/issues/comments?since=${encodeURIComponent(since)}&per_page=100`),
      };
    });
  }
  // Comments only for the pulls that could fill "awaiting landing": a claude/ head, not a mailbox, closing a dispatched card.
  const dispatched = new Set(Object.entries(snapshot.repos).flatMap(([repo, s]) => s.dispatched.map((i) => `${repo}#${i.number}`)));
  for (const [repo, s] of Object.entries(snapshot.repos)) {
    orUnread(repo, () => {
      for (const p of s.pulls) {
        if (mailboxOwner(p) !== null || !String(p.head?.ref ?? '').startsWith(CARD_BRANCH_PREFIX)) continue;
        if (!closingRefs(p.body, repo).some((k) => dispatched.has(k))) continue;
        s.comments[String(p.number)] = need(`/repos/${repo}/issues/${p.number}/comments?per_page=100`);
      }
    });
  }
  return snapshot;
}

function sendStroke(plan, { json }) {
  const dir = mkdtempSync(join(tmpdir(), 'fleet-roster-'));
  try {
    const file = join(dir, 'actions.json');
    writeFileSync(file, `${JSON.stringify(plan.actions, null, 2)}\n`);
    const r = spawnSync(process.execPath, [join(PM_DIR, 'fleet-write', 'dispatch.mjs'), '--repo', plan.board, '--actions-file', file, ...(json ? ['--json'] : [])], { stdio: 'inherit', cwd: REPO_ROOT });
    return typeof r.status === 'number' ? r.status : EXIT_PREREQUISITE;
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

const USAGE = [
  'usage:',
  '  node scripts/pm/fleet-roster.mjs [--repos owner/a,owner/b,…] [--json]',
  '  node scripts/pm/fleet-roster.mjs [--repos …] --write <issue> [--board owner/name] [--dry-run]',
  '  node scripts/pm/fleet-roster.mjs --fixture <snapshot.json> [--json] [--now <iso>]',
  '  node scripts/pm/fleet-roster.mjs --health [--repos …] [--json] [--fixture <snapshot.json>] [--now <iso>]',
  '  node scripts/pm/fleet-roster.mjs --self-test',
  `  Exits: ${EXIT_OK} done · ${EXIT_USAGE} usage or refused stroke · ${EXIT_PREREQUISITE} prerequisite · ${EXIT_INCOMPLETE} without --write: a repository was not read (named) · ${EXIT_REFUSED} under --write: refused on board state · 5+ the relay's own exit`,
  `  --health exits: ${EXIT_OK} complete · ${EXIT_USAGE} usage · ${EXIT_PREREQUISITE} no repository answered · ${EXIT_INCOMPLETE} INCOMPLETE (a gap named)`,
].join('\n');

async function runHealth(opts) {
  let get = pacedSearch(ghApi, sleepMs);
  let repos = opts.repos;
  let nowIso = opts.now;
  if (opts.fixture !== null) {
    let health;
    try {
      health = JSON.parse(readFileSync(opts.fixture, 'utf8')).health;
    } catch (e) {
      console.error(`✗ fleet-roster --health: could not read the fixture ${opts.fixture} — ${e.message}.`);
      return EXIT_PREREQUISITE;
    }
    if (!health || typeof health !== 'object' || !health.repos) {
      console.error(`✗ fleet-roster --health: the fixture ${opts.fixture} carries no \`health\` section.`);
      return EXIT_PREREQUISITE;
    }
    get = healthFixtureGet(health);
    if (!opts.reposGiven) repos = Object.keys(health.repos);
    nowIso ??= health.now ?? null;
  }
  const now = new Date(nowIso ?? Date.now()).toISOString().replace(/\.\d{3}Z$/, 'Z');
  const h = await readHealth(repos, { get, nowMs: Date.parse(now) });
  console.log(opts.json ? JSON.stringify(healthJson(h, { now }), null, 2) : renderHealth(h, { now }));
  return healthExit(h);
}

/** `get` and `send` are injected by the self-test only. */
export async function main(argv, { env = process.env, get = ghApi, send = sendStroke } = {}) {
  const opts = parseArgs(argv);
  if (opts.help) {
    console.log(USAGE);
    return EXIT_OK;
  }
  if (opts.selfTest) return selfTest();
  if (opts.errors.length) {
    for (const e of opts.errors) console.error(`fleet-roster: ${e}`);
    console.error(`\n${USAGE}`);
    return EXIT_USAGE;
  }
  if (opts.health) return runHealth(opts);
  let snapshot;
  let repos = opts.repos;
  try {
    if (opts.fixture !== null) {
      snapshot = JSON.parse(readFileSync(opts.fixture, 'utf8'));
      repos = [...Object.keys(snapshot.repos ?? {}), ...Object.keys(snapshot.unread ?? {})].sort();
    } else snapshot = readLive(repos, { since: activitySince(opts.now ?? new Date().toISOString()), get, publicOnly: opts.write !== null && !opts.reposGiven });
  } catch (e) {
    console.error(`✗ fleet-roster: ${opts.fixture !== null ? `could not read the fixture ${opts.fixture}` : 'a read failed'} — ${e.message}. Nothing was written.`);
    return EXIT_PREREQUISITE;
  }
  const unread = gapsOf(snapshot);
  if (unread.length && !Object.keys(snapshot.repos ?? {}).length) {
    console.error(`✗ fleet-roster: no repository answered — ${gapText(unread, { writing: false })}. Nothing was written.`);
    return EXIT_PREREQUISITE;
  }
  const now = new Date(opts.now ?? snapshot.now ?? Date.now()).toISOString().replace(/\.\d{3}Z$/, 'Z');
  const rows = buildRows(snapshot, { now });
  const unassigned = unassignedMailboxes(snapshot, rows);
  const inboxes = inboxTotals(snapshot);
  const printedExit = unread.length ? EXIT_INCOMPLETE : EXIT_OK;
  if (opts.json) {
    console.log(JSON.stringify({ now, repos, unread: unread.map(({ repo, why }) => ({ repo, why })), rows, unassignedMailboxes: unassigned, inboxes }, null, 2));
    return printedExit;
  }
  const session = env.OS_FLEET_SESSION || env.CLAUDE_CODE_REMOTE_SESSION_ID || null;
  if (opts.write === null) {
    console.log(renderBody(rows, { now, repos, session, unassigned, inboxes, gaps: unread, reposGiven: opts.reposGiven || opts.fixture !== null }));
    if (unread.length) console.error(`fleet-roster INCOMPLETE — not read: ${gapText(unread, { writing: false })}. Their seats are not in this table.`);
    return printedExit;
  }
  const read = get(`/repos/${opts.board}/issues/${opts.write}`);
  if (!read.ok) {
    console.error(`✗ fleet-roster: could not read #${opts.write} on ${opts.board} — ${read.error}. Nothing was sent.`);
    return EXIT_PREREQUISITE;
  }
  const refusal = writeRefusal(read.value, opts.write);
  if (refusal) {
    console.error(`✗ fleet-roster: ${refusal}. Nothing was sent.`);
    return EXIT_REFUSED;
  }
  const kept = keptRows(read.value.body, Object.keys(snapshot.repos));
  const gaps = gapsOf(snapshot, kept);
  const plan = planWrite({ board: opts.board, issue: opts.write, body: renderBody(rows, { now, repos, session, unassigned, inboxes, gaps, kept, reposGiven: opts.reposGiven }) });
  if (plan.errors.length) {
    for (const e of plan.errors) console.error(`✗ fleet-roster: REFUSED by the relay validator — ${e}`);
    console.error('  Nothing was sent.');
    return EXIT_USAGE;
  }
  const notRead = gaps.length ? ` Not read: ${gapText(gaps, { writing: true })}.` : '';
  if (opts.dryRun) {
    console.log(`fleet-roster: DRY RUN — #${opts.write} on ${opts.board} is a roster issue; this stroke would be sent.${notRead}\n${JSON.stringify(plan.actions, null, 2)}`);
    return EXIT_OK;
  }
  const code = send(plan, opts);
  if (code === EXIT_OK) console.log(`✓ fleet-roster: #${opts.write} on ${opts.board} regenerated (${rows.length} seat rows).${notRead}`);
  return code;
}

// ---------------------------------------------------------------------------
// Self-test — battery roster, floor and handshake (AGENTS.md § Writing a `--self-test`)
// ---------------------------------------------------------------------------

let selfTestReachedVerdict = false;

const SELF_TEST_BATTERIES = Object.freeze({
  'arguments: modes and every refusal': 9,
  'seat titles: lane, seat, repo, status, account, project': 13,
  'wall notes, closing refs, verdicts and mailboxes': 13,
  // 25 → 29: the L2 seat's row, its claim reading, the lane-word pin (lanes/l2-review.md, #29242).
  // 29 → 24: a `domain:` row owns no card any more — nine ownership cases become four that pin it owning nothing,
  // and the positive ownership cases move, as five, to the repo-lane battery below.
  'the fixture snapshot: rows for the three repos': 24,
  'a repo-lane seat owns its repo\'s cards by account: in flight, landing, merge, ruling': 7,
  // 13 → 14: the lane-grammar pin (the signature alternation equals the opener's lane-word lists, `coordinator` aside).
  'one account on two seats of a lane: the second seat reads its own traces': 14,
  'a seat named by its account: `LANE@ACCOUNT` is a row of its own, read by lane AND account beside `LANE#N` (ruling record 7249169754)': 13,
  'the rendered body: marker, columns, footer, determinism': 11,
  'refusing to overwrite what is not the roster': 6,
  'a repository that does not answer: read on, name it, keep its rows': 19,
  'the CLI: fixture runs offline, usage errors are exit 2': 6,
  'paging: a three-page read through the loop equals the slurped array': 4,
  'the health rule text: every phrase --health is built from is in the file that writes it': 4,
  // 25 → 28: 发版阻塞 reads the two release boards whatever `--repos` holds; a board that does not answer is a gap.
  '--health: five indicators off one walk, every count checked, every gap named': 28,
});
const SELF_TEST_BATTERY_FLOOR = 14;

/**
 * The self-test runs under an EMPTY retired-number table, never the checked-in one: a row added to
 * `seat-numbers.mjs` for a real seat must not move a fixture's reading. A case that proves a row's
 * effect injects its own table through `withSeatNumbers`, nested inside this one.
 */
function selfTest() {
  return withSeatNumbers([], selfTestBody);
}

async function selfTestBody() {
  let failed = 0;
  let current = null;
  const seen = new Map();
  const battery = (name) => {
    current = name;
  };
  const t = (name, got, want) => {
    seen.set(current, (seen.get(current) ?? 0) + 1);
    const ok = JSON.stringify(got) === JSON.stringify(want);
    if (!ok) {
      failed += 1;
      console.error(`✗ [${current}] ${name}\n    got  ${JSON.stringify(got)}\n    want ${JSON.stringify(want)}`);
    }
  };

  battery('arguments: modes and every refusal');
  const d = parseArgs([]);
  t('defaults: the default repos, board objectstack, no write', [d.errors, d.repos, d.board, d.write], [[], [...DEFAULT_REPOS], DEFAULT_BOARD, null]);
  t('--repos splits on commas', parseArgs(['--repos', 'o/a, o/b']).repos, ['o/a', 'o/b']);
  t('a repo not shaped owner/name is refused', parseArgs(['--repos', 'nope']).errors.some((e) => e.includes('owner/name')), true);
  t('a repo named twice is refused', parseArgs(['--repos', 'o/a,o/a']).errors.some((e) => e.includes('twice')), true);
  t('--write takes a number', [parseArgs(['--write', '12']).write, parseArgs(['--write', '1x']).errors.some((e) => e.includes('issue number'))], [12, true]);
  t('--write with --json is refused', parseArgs(['--write', '3', '--json']).errors.some((e) => e.includes('pick one')), true);
  t('--write with --fixture is refused', parseArgs(['--write', '3', '--fixture', 'f.json']).errors.some((e) => e.includes('fixture')), true);
  t('--dry-run without --write is refused', parseArgs(['--dry-run']).errors.some((e) => e.includes('--dry-run')), true);
  t('an unknown flag is refused, never ignored', parseArgs(['--bogus']).errors.some((e) => e.includes('--bogus')), true);

  battery('seat titles: lane, seat, repo, status, account, project');
  const seat = (title, extra = {}) => parseSeat({ number: 1, title, body: '', labels: ['pm:seat'], assignees: [], ...extra }, 'objectstack-ai/objectstack');
  const devx = seat('[PM seat] domain:devx @ objectstack — 🟢 os-elon-musk · 由 os-elon-musk 账户的项目负责');
  t('domain lane @ its repo, seat 1, seated account and project', [devx.lane, devx.seat, devx.repo, devx.status, devx.account, devx.project], ['domain:devx', 1, 'objectstack-ai/objectstack', 'seated', 'os-elon-musk', 'os-elon-musk']);
  const s2 = seat('[PM seat] domain:skills · seat 2 — 🟢 os-elon-musk');
  t('· seat N is the seat number', [s2.lane, s2.seat], ['domain:skills', 2]);
  const ui = seat('[PM seat] domain:ui @ objectui · seat 5 — 🟢 os-tesla · session_01KUxVUa7');
  t('@ <name> moves the repo into the board owner', [ui.repo, ui.seat, ui.account], ['objectstack-ai/objectui', 5, 'os-tesla']);
  const cloud = seat('[PM seat] repo:cloud#1 — 🟢 baozhoutao · session_01FSg7JRUiTPo8GrgT38tAWP');
  t('repo:x#N is lane repo:x, seat N, repo x', [cloud.lane, cloud.seat, cloud.repo], ['repo:cloud', 1, 'objectstack-ai/cloud']);
  const vac = seat('[PM seat] domain:cli · seat 2 — ⏳ vacant', { assignees: [{ login: 'os-x' }] });
  t('⏳ vacant has no account even with a stale assignee', [vac.status, vac.account], ['vacant', null]);
  t('🔴 vacant reads as vacant', seat('[PM seat] repo:objectui — 🔴 vacant · last shift').status, 'vacant');
  const rt = seat('[PM seat] triage (objectstack-wide) — 🟢 Routine · session_01A · trig_01N (hourly)');
  t('🟢 Routine is a routine seat with no account, lane triage', [rt.routine, rt.account, rt.lane], [true, null, 'triage']);
  const sess = seat('[PM seat] domain:spec · seat 5 — 🟢 session_01Sfe5YjBLwB9J3y8fvm2xq1 · 落地 8', { assignees: [] });
  t('🟢 <session id> is not a login; no assignee ⇒ no account', sess.account, null);
  const held = seat('[PM seat] repo:www.objectos.ai — 🟢 held · hotlong', { assignees: [{ login: 'hotlong' }] });
  t('🟢 held falls back to the assignee', [held.account, held.repo], ['hotlong', 'objectstack-ai/www.objectos.ai']);
  t('由X账户 without spaces is read', seat('[PM seat] domain:cli — 🟢 os-sales · 由Sales账户的项目负责').project, 'Sales');
  t('a quoted order and the XX placeholder name no holder', [projectOf('order: 「坐席位贴，并注明「由XX账户的项目负责」」'), projectOf('由XX账户的项目负责'), projectOf(undefined)], [null, null, null]);
  t('director(项目总监) is lane director', seat('[PM seat] director(项目总监) — ⏳ vacant · 第 47 场').lane, 'director');
  t('a title that is not a status board is skipped', seat('Fleet seat registry'), null);

  battery('wall notes, closing refs, verdicts and mailboxes');
  t('Wall: line is the note', wallNoteOf('## 1\n- **Wall:** limit reached, resets at 18:00Z\n'), 'limit reached, resets at 18:00Z');
  t('撞墙： full-width colon is read', wallNoteOf('撞墙：等 20:00 重置'), '等 20:00 重置');
  t('a mid-line mention is not a note', wallNoteOf('we hit the Wall: no'), null);
  t('no body, no note', wallNoteOf(undefined), null);
  t('Fixes #n in the same repo', closingRefs('Fixes #25416', 'o/r'), ['o/r#25416']);
  t('cross-repo Closes owner/name#n', closingRefs('Closes objectstack-ai/hotcrm#12 and resolves #3', 'o/r'), ['objectstack-ai/hotcrm#12', 'o/r#3']);
  t('Refs #n does not close', closingRefs('Refs #9', 'o/r'), []);
  t('席位核对 with **ACCEPT** is a verdict', hasLandingVerdict([{ body: '## 席位核对\n\n**ACCEPT** · `repo:hotcrm` seat 1' }]), true);
  t('席位核对 with REJECT is not', hasLandingVerdict([{ body: '## 席位核对\n\nREJECT · rework' }]), false);
  t('Contract review VERDICT: PASS is a verdict', hasLandingVerdict([{ body: '## Contract review\n\nServed-tier: x\n\n**VERDICT: PASS**' }]), true);
  t('an ACCEPT outside a seat record is not', hasLandingVerdict([{ body: 'ACCEPT this please' }]), false);
  t('the live inline heading `## 席位核对 — ACCEPT · …` is a verdict', hasLandingVerdict([{ body: '## 席位核对 — ACCEPT · domain:skills#2 · session_01x · 2026-10-26T12:30Z\n\n1. 范围 ✓' }]), true);
  t('⛔ an inline REWORK heading is not, whatever a later line opens with', hasLandingVerdict([{ body: '## 席位核对 — REWORK · 补测试\n\nACCEPT once the test lands' }]), false);
  t('a blockquoted record is read as H69 reads it', hasLandingVerdict([{ body: '> ## 席位核对\n>\n> **ACCEPT** · seat 1' }]), true);
  t('⛔ an ACCEPT line ABOVE the heading is not the record\'s verdict', hasLandingVerdict([{ body: 'ACCEPT\n\n## 席位核对\n\nREWORK · rework' }]), false);
  t('the heading is H69\'s marker, imported not re-spelled: the three measured bodies read record alike', ['## 席位核对\n\n**ACCEPT** · x', '## 席位核对 — ACCEPT · x', '## Contract review\n\n**VERDICT: PASS**'].map((b) => `${seatRecord.SEAT_RECORD_MARKER.test(b)}/${hasLandingVerdict([{ body: b }])}`), ['true/true', 'true/true', 'false/true']);
  t('the mailbox constants are the opener\'s own, imported not re-spelled', [MAILBOX_LABEL, LEDGER_EXCLUSION, MAILBOX_BRANCH_PREFIX], [mailboxOpen.MAILBOX_LABEL, mailboxOpen.LEDGER_EXCLUSION, mailboxOpen.MAILBOX_BRANCH_PREFIX]);
  t('whose mailbox a pull is, and a seat row\'s slug, are the opener\'s own readings — imported, not re-spelled', [mailboxOwner === mailboxOpen.mailboxOwner, seatKey === mailboxOpen.seatKey, seatSlugOf({ lane: 'domain:ui', seat: 4 }), seatSlugOf({ lane: 'triage', seat: 1 }), seatSlugOf({ lane: 'security', seat: 1 })], [true, true, 'ui-4', 'triage-1', 'security-1']);

  battery('the fixture snapshot: rows for the three repos');
  const fixture = JSON.parse(readFileSync(FIXTURE_PATH, 'utf8'));
  const rows = buildRows(fixture, { now: fixture.now });
  const row = (post, repo = 'objectstack-ai/objectstack') => rows.find((r) => r.post === post && r.board === repo);
  t('order is (repo, lane, seat)', rows.map((r) => `${r.repo.split('/')[1]}:${r.lane}:${r.seat}`), [
    'hotcrm:repo:hotcrm:1',
    'hotcrm:repo:hotcrm:2',
    'objectstack:domain:devx:1',
    'objectstack:domain:devx:2',
    'objectstack:domain:skills:1',
    'objectstack:domain:skills:2',
    'objectstack:epic:#26676:1',
    'objectstack:epic:#27293:1',
    'objectstack:epic:#27293:2',
    'objectstack:epic:#28800:2',
    'objectstack:review:1',
    'objectstack:triage:1',
    'objectui:domain:ui:1',
    'objectui:domain:ui:4',
  ]);
  const laneListed = (lane) => (lane.includes(':') ? [...mailboxOpen.SEAT_LANE_KINDS, mailboxOpen.SEAT_EPIC_KIND].includes(lane.slice(0, lane.indexOf(':'))) : mailboxOpen.SEAT_BARE_LANES.includes(lane));
  t('every fixture lane is a kind or bare word from the opener\'s lane-word lists — imported, not re-spelled', [...new Set(rows.map((r) => r.lane))].map((lane) => `${lane}:${laneListed(lane)}`), ['repo:hotcrm:true', 'domain:devx:true', 'domain:skills:true', 'epic:#26676:true', 'epic:#27293:true', 'epic:#28800:true', 'review:true', 'triage:true', 'domain:ui:true']);
  const os = (number) => ({ repo: 'objectstack-ai/objectstack', number });
  const ep = (post) => (({ lane, seat, status, mark, account, mailbox, suspectedWall, inFlight }) => ({ lane, seat, status, mark, account, mailbox, suspectedWall, inFlight }))(row(post));
  t('⭐ an epic parent is a row: lane epic:#n, the seat its open mailbox names, seated by that login, the mailbox in its column — and, stale with no in-flight read, never 疑似撞墙', ep(27293), { lane: 'epic:#27293', seat: 1, status: 'seated', mark: '🟢', account: 'sunhaolin', mailbox: [os(25397)], suspectedWall: false, inFlight: [] });
  t('⭐ an epic parent with no mailbox open is one row, seat 1, status unknown — an epic seat nobody can ring shows as one', ep(26676), { lane: 'epic:#26676', seat: 1, status: 'unknown', mark: null, account: null, mailbox: [], suspectedWall: false, inFlight: [] });
  t('⛔ a pm:epic child (a session, no sub-issues, no mailbox named after it) and a parent with no session registration are no row', rows.filter((r) => r.post === 28647 || r.post === 27108).length, 0);
  t('⭐ a head-only epic mailbox (no `Mailbox-of:` line) seats its row by slug, as the mailbox column reads it', (({ post, seat, status, account, mailbox }) => ({ post, seat, status, account, mailbox }))(rows.find((r) => r.post === 27293 && r.seat === 2)), { post: 27293, seat: 2, status: 'seated', account: 'os-bill', mailbox: [os(25400)] });
  t('⭐ a parent delegated before its first sub-issue is a row once its PM opened a mailbox — seated, never flagged as on no seat row', [ep(28800), unassignedMailboxes(fixture, rows).some((m) => m.ref.number === 25399)], [{ lane: 'epic:#28800', seat: 2, status: 'seated', mark: '🟢', account: 'os-tesla', mailbox: [os(25399)], suspectedWall: false, inFlight: [] }, false]);
  t('the two conditions apart: registration + a held seat is a row without sub-issues; registration alone, or a held seat with no registration, is not', [isSeatedFreshEpic({ body: 'session_01Abcd' }, new Map([[1, 'a']])), isSeatedFreshEpic({ body: 'session_01Abcd' }, new Map()), isSeatedFreshEpic({ body: 'no id' }, new Map([[1, 'a']])), [...epicSeatsHeld('epic:#27293', readMailboxes(fixture)).keys()]], [true, false, false, [1, 2]]);
  t('isEpicParent is both halves of H45\'s delegation signals, over every fixture epic and a bare card', await (async () => { const { h45DelegationNodeSignals } = await import('./check-half-states.mjs'); return [...fixture.repos['objectstack-ai/objectstack'].epics, {}].map((i) => { const h = h45DelegationNodeSignals(i); return isEpicParent(i) === (h.subIssues && h.registration); }); })(), [true, true, true, true, true, true]);
  t('the non-seat issue in the seat list is skipped', rows.some((r) => r.post === 999), false);
  t('today’s three seats carry the right accounts', [row(19287).account, row(6023).account, row(1353, 'objectstack-ai/hotcrm').account], ['os-elon-musk', 'os-elon-musk', 'os-elon-musk']);
  t('⛔ a retired `domain:` seat row owns no card: its account\'s dispatched cards sit on no domain row, the label on them notwithstanding', [row(6023).inFlight, row(20163).inFlight, row(19287).inFlight], [[], [], []]);
  t('⛔ …nor on a sibling board\'s `domain:` row', [row(5560, 'objectstack-ai/objectui').inFlight, row(10243, 'objectstack-ai/objectui').inFlight], [[], []]);
  t('⛔ …so a domain row holds no landing, no merge and no ruling either', [row(19287).awaitingLanding, row(19287).awaitingMerge, row(6023).awaitingRuling, row(19287).awaitingRuling], [[], [], [], []]);
  t('…while the post still shows as a row, its lane, status and account read off the title', [row(6023).lane, row(6023).status, row(6023).account], ['domain:devx', 'seated', 'os-elon-musk']);
  t('a pm:mailbox PR closing a card never counts as landing', row(6023).awaitingLanding, []);
  t('a PR with no verdict does not count', row(1353, 'objectstack-ai/hotcrm').awaitingLanding, []);
  t('⛔ a pull labelled `needs-user-decision` (the retired shape) is awaiting merge nowhere, and awaiting ruling never counts a pull', [rows.some((r) => r.awaitingMerge.length && r.post !== 19287), rows.some((r) => r.awaitingRuling.some((x) => x.number === 25401))], [false, false]);
  t('the two inbox halves are counted apart, every repo in, and never summed', inboxTotals(fixture), { decisionCards: 2, awaitingMergePulls: 1 });
  t('⭐ the mailbox column is the SEAT\'s pm:mailbox PR — by body line on a --head branch, by head slug, by both', [row(6023).mailbox, row(19287).mailbox, row(20163).mailbox], [[os(25392)], [os(25393)], [os(25394)]]);
  t('⛔ one login on three seats: each seat shows only its own mailbox, and a seat that opened none shows none', [row(6023).mailbox.length, row(19287).mailbox.length, row(1353, 'objectstack-ai/hotcrm').mailbox], [1, 1, []]);
  t('⛔ a legacy per-login mailbox and a seat no post or open epic parent carries sit on no row — flagged, never attributed to the login\'s seats', [unassignedMailboxes(fixture, rows).map((m) => [m.ref.number, m.seat, m.login, m.why]), [row(5560, 'objectstack-ai/objectui').mailbox, row(10243, 'objectstack-ai/objectui').mailbox]], [[[25395, null, 'os-sales', 'legacy per-login, names no seat'], [25396, 'domain:spec#5', 'os-tesla', 'no seat post or epic parent carries this seat'], [25398, 'epic:#28130#1', 'os-zhuang', 'no seat post or epic parent carries this seat']], [[], []]]);
  t('stale and no wall note ⇒ 疑似撞墙; a wall note silences it; vacant never', [row(20163).suspectedWall, row(5560, 'objectstack-ai/objectui').suspectedWall, row(5560, 'objectstack-ai/objectui').wallNote, row(7623).suspectedWall], [true, false, 'limit reached, resets at 15:00Z', false]);
  const rv = (({ lane, seat, status, account, sharesWith, inFlight, awaitingLanding, awaitingRuling, mailbox, lastActivity, suspectedWall }) => ({ lane, seat, status, account, sharesWith, inFlight, awaitingLanding, awaitingRuling, mailbox, lastActivity, suspectedWall }))(row(25500));
  t('⭐ an L2 seat under the OLD lane word is still a row: lane `review`, seated by its login, never sharing; in flight = the open pulls whose current head its live Contract-review-claim holds, its mailbox in its column, and its last activity the claim comment', rv, { lane: 'review', seat: 1, status: 'seated', account: 'os-zhuang', sharesWith: null, inFlight: [os(25433)], awaitingLanding: [], awaitingRuling: [], mailbox: [os(25434)], lastActivity: '2026-10-23T13:30:00Z', suspectedWall: false });
  t('⛔ of the fixture\'s three review-signed claims only the live one on the current head counts: the expired one (2 h) and the one on a moved head hold nothing', [fixture.repos['objectstack-ai/objectstack'].recentComments.filter((c) => /^review#/.test(c.body)).length, [...reviewClaims(fixture, { now: fixture.now }).entries()].map(([k, v]) => `${k}=${v.map((r) => r.number)}`)], [3, ['review#1=25433']]);
  t('⛔ a claim signed by a lane seat, or by nobody, is no review in-flight; an L2 seat holds no dispatched card of the lanes', [reviewClaims({ repos: { r: { pulls: [{ number: 1, state: 'open', head: { sha: 'a'.repeat(40) } }], recentComments: [{ issue_url: 'x/issues/1', created_at: fixture.now, body: `domain:ui#1 · a · session_01Abcdef\n\nContract-review-claim: session_01Abcdef · head ${'a'.repeat(40)} · ${fixture.now}` }, { issue_url: 'x/issues/1', created_at: fixture.now, body: `Contract-review-claim: session_01Abcdef · head ${'a'.repeat(40)} · ${fixture.now}` }] } } }, { now: fixture.now }).size, rows.filter((r) => isL2ReviewLane(r.lane) && r.inFlight.some((p) => fixture.repos['objectstack-ai/objectstack'].dispatched.some((d) => d.number === p.number))).length], [0, 0]);
  t('the L2 lane words are the opener\'s — imported, not a third spelling — and both are bare lanes', [mailboxOpen.L2_REVIEW_LANE_WORDS.every((w) => mailboxOpen.SEAT_BARE_LANES.includes(w)), mailboxOpen.L2_REVIEW_LANE_WORDS.map(isL2ReviewLane), isL2ReviewLane('triage')], [true, [true, true], false]);
  t('⭐ a NEW L2 seat reads under its own word: the title `l2-review · seat 2` parses to lane `l2-review` seat 2 (never lane `l`), and a live claim signed `l2-review#2` is that seat\'s in-flight — keyed by the word it signed, beside a `review#1` claim on another pull', (() => { const s = seat('[PM seat] l2-review · seat 2 — 🟢 os-tesla'); const head = 'b'.repeat(40); const claim = (sig) => ({ created_at: fixture.now, body: `${sig} · os-tesla · session_01Abcdef\n\nContract-review-claim: session_01Abcdef · head ${head} · ${fixture.now}` }); const held = reviewClaims({ repos: { r: { pulls: [{ number: 1, state: 'open', head: { sha: head } }, { number: 2, state: 'open', head: { sha: head } }], recentComments: [{ issue_url: 'x/issues/1', ...claim('l2-review#2') }, { issue_url: 'x/issues/2', ...claim('review#1') }] } } }, { now: fixture.now }); return [s.lane, s.seat, s.status, s.account, [...held.entries()].map(([k, v]) => `${k}=${v.map((p) => p.number)}`).sort()]; })(), ['l2-review', 2, 'seated', 'os-tesla', ['l2-review#2=1', 'review#1=2']]);

  battery('a repo-lane seat owns its repo\'s cards by account: in flight, landing, merge, ruling');
  {
    // The fixture with its four objectstack domain seat posts retitled to the repo lane, the shape every live seat
    // post carries since lanes became seats plus epics. Same cards, same pulls: what moves is who holds them.
    const RETITLE = { 6023: '[PM seat] repo:objectstack — 🟢 os-elon-musk · 由 os-elon-musk 账户的项目负责 · area:build', 20163: '[PM seat] repo:objectstack · seat 2 — 🟢 os-sales · area:fleet', 7623: '[PM seat] repo:objectstack · seat 3 — ⏳ vacant', 19287: '[PM seat] repo:objectstack · seat 4 — 🟢 os-elon-musk · area:ai' };
    const OS = 'objectstack-ai/objectstack';
    const retitled = JSON.parse(JSON.stringify(fixture));
    retitled.repos[OS].seats = retitled.repos[OS].seats.map((p) => (RETITLE[p.number] ? { ...p, title: RETITLE[p.number] } : p));
    const rrows = buildRows(retitled, { now: retitled.now });
    const rr = (post) => rrows.find((r) => r.post === post && r.board === OS);
    t('⭐ in flight: each seat\'s account\'s dispatched cards on its repo, a `domain:*` label on the card read by nobody', [rr(6023).inFlight.map((c) => c.number), rr(20163).inFlight.map((c) => c.number)], [[25412, 25416, 25500], [25300]]);
    t('one account on two seats of a lane: cards on the lowest seat, the other reads = seat 1', [rr(19287).sharesWith, rr(19287).inFlight], [1, []]);
    t('awaiting landing: the ACCEPTed claude/ PR only — a pm:mailbox PR closing a card never counts', rr(6023).awaitingLanding, [os(25427)]);
    t('⭐ a pull carrying `pm:awaiting-merge` that closes an in-flight card sits on that card\'s seat, in its own column — the PR half of the inbox', rr(6023).awaitingMerge, [os(25427)]);
    t('a ruling sits on the seat its assignee holds, else the lane\'s lowest seated seat', [rr(6023).awaitingRuling.map((c) => c.number), rr(20163).awaitingRuling], [[25344, 25373], []]);
    t('last activity is the newest of post and in-flight cards', [rr(6023).lastActivity, rr(20163).lastActivity], ['2026-10-23T13:59:00Z', '2026-10-23T02:00:00Z']);
    t('⛔ a vacant repo-lane seat holds nothing', [rr(7623).inFlight, rr(7623).awaitingRuling, rr(7623).suspectedWall], [[], [], false]);
  }

  battery('one account on two seats of a lane: the second seat reads its own traces');
  {
    const NOW = '2026-11-02T04:00:00Z';
    const R = 'objectstack-ai/objectstack';
    const fresh = '2026-11-02T03:00:00Z'; // 1 h before NOW
    const stale = '2026-11-01T20:00:00Z'; // 8 h before NOW, past STALE_HOURS
    const sig = (laneSeat, account = 'os-pm') => `${laneSeat} · ${account} · session_01SharedSeatSess`;
    const snap = ({ mailboxAt = null, comments = [], seat1MailboxAt = null } = {}) => ({
      repos: {
        [R]: {
          seats: [
            { number: 100, title: '[PM seat] repo:objectstack — 🟢 os-pm', body: '', labels: ['pm:seat'], assignees: ['os-pm'], updated_at: '2026-10-30T00:00:00Z' },
            { number: 200, title: '[PM seat] repo:objectstack · seat 2 — 🟢 os-pm', body: '', labels: ['pm:seat'], assignees: ['os-pm'], updated_at: '2026-10-31T00:00:00Z' },
          ],
          dispatched: [{ number: 300, labels: ['pm:dispatched'], assignees: ['os-pm'], updated_at: fresh }],
          rulings: [],
          pulls: [
            ...(seat1MailboxAt ? [{ number: 401, state: 'open', head: { ref: 'mailbox/os-pm/repo-objectstack-1' }, body: 'Mailbox-of: repo:objectstack#1 · os-pm', labels: ['pm:mailbox'], updated_at: seat1MailboxAt }] : []),
            ...(mailboxAt ? [{ number: 402, state: 'open', head: { ref: 'mailbox/os-pm/repo-objectstack-2' }, body: 'Mailbox-of: repo:objectstack#2 · os-pm', labels: ['pm:mailbox'], updated_at: mailboxAt }] : []),
          ],
          comments: {},
          recentComments: comments,
        },
      },
    });
    const seat2 = (s) => (({ sharesWith, inFlight, mailbox, lastActivity, suspectedWall }) => ({ sharesWith, inFlight, mailbox, lastActivity, suspectedWall }))(buildRows(s, { now: NOW }).find((r) => r.post === 200));
    t('no trace of its own: seat 2 reads = seat 1, its post alone, and is flagged', seat2(snap()), { sharesWith: 1, inFlight: [], mailbox: [], lastActivity: '2026-10-31T00:00:00Z', suspectedWall: true });
    t('⭐ a fresh mailbox pull lifts the flag, and the in-flight cell still reads = seat 1', seat2(snap({ mailboxAt: fresh })), { sharesWith: 1, inFlight: [], mailbox: [{ repo: R, number: 402 }], lastActivity: fresh, suspectedWall: false });
    t('⭐ a fresh comment signed repo:objectstack#2 lifts the flag', seat2(snap({ comments: [{ body: `${sig('repo:objectstack#2')}\n\n## 席位核对 — ACCEPT`, updated_at: fresh }] })), { sharesWith: 1, inFlight: [], mailbox: [], lastActivity: fresh, suspectedWall: false });
    t('⛔ mailbox and signed comment both older than STALE_HOURS: flagged, last activity the newer of them', seat2(snap({ mailboxAt: stale, comments: [{ body: sig('repo:objectstack#2'), updated_at: '2026-11-01T19:00:00Z' }] })), { sharesWith: 1, inFlight: [], mailbox: [{ repo: R, number: 402 }], lastActivity: stale, suspectedWall: true });
    t('⛔ by seat, never by account: seat 1\'s fresh signed comment and fresh mailbox, same account, leave seat 2 flagged', seat2(snap({ seat1MailboxAt: fresh, comments: [{ body: sig('repo:objectstack#1'), updated_at: fresh }] })).suspectedWall, true);
    t('⛔ another lane\'s seat 2, or a seat-2 signature on a repo: lane, is not this seat', seat2(snap({ comments: [{ body: sig('domain:ui#2'), updated_at: fresh }, { body: sig('repo:server#2'), updated_at: fresh }] })).suspectedWall, true);
    t('⛔ a signature that is not the FIRST non-empty line, or is spelled wrong, signs nothing', seat2(snap({ comments: [{ body: `Claim: x\n${sig('repo:objectstack#2')}`, updated_at: fresh }, { body: 'repo:objectstack#2 - os-pm - session_01SharedSeatSess', updated_at: fresh }, { body: 'repo:objectstack#2 · os-pm · session_01x', updated_at: fresh }] })).suspectedWall, true);
    t('the newest of the four traces wins, and the comment\'s updated_at is its time', seat2(snap({ mailboxAt: '2026-11-02T01:00:00Z', comments: [{ body: sig('repo:objectstack#2'), created_at: '2026-11-02T00:00:00Z', updated_at: '2026-11-02T03:30:00Z' }, { body: sig('repo:objectstack#2'), updated_at: '2026-11-02T02:00:00Z' }] })).lastActivity, '2026-11-02T03:30:00Z');
    t('seat 1 keeps its cards and reads its own traces too', (({ inFlight, lastActivity, suspectedWall }) => ({ inFlight, lastActivity, suspectedWall }))(buildRows(snap({ comments: [{ body: sig('repo:objectstack#1'), updated_at: '2026-11-02T03:45:00Z' }] }), { now: NOW }).find((r) => r.post === 100)), { inFlight: [{ repo: R, number: 300 }], lastActivity: '2026-11-02T03:45:00Z', suspectedWall: false });
    t('the rendered row keeps = seat 1 and drops the flag once a trace is fresh', (() => {
      const line = renderBody(buildRows(snap({ mailboxAt: fresh }), { now: NOW }), { now: NOW, repos: [R] }).split('\n').find((l) => l.includes('/issues/200)'));
      return [line.includes('| = seat 1 |'), line.includes(SUSPECTED_WALL)];
    })(), [true, false]);
    t('the comment read starts STALE_HOURS before now, and the footer names it', [activitySince(NOW), readsFor([R]).some((q) => q.startsWith(`GET /repos/${R}/issues/comments?since=`))], ['2026-11-01T22:00:00Z', true]);
    t('the signature pattern is check-half-states\' SEAT_SIGNATURE_LINE, imported — no second spelling of the lane alternation in this file (and the awaiting-merge label rides the same import, no second spelling of it either)', [/^import \{ GOVERNED_PR_AWAITING_MERGE_LABEL, readSignatureLine, SEAT_SIGNATURE_LINE, seatIdOf, seatMarkOf, seatNameId, seatNumbersOf, seatTitleAccount, signedSeatId, withSeatNumbers \} from '\.\/check-half-states\.mjs';$/mu.test(readFileSync(SELF_PATH, 'utf8')), readFileSync(SELF_PATH, 'utf8').includes(['triage', 'director', 'coordinator'].join('|')), readFileSync(SELF_PATH, 'utf8').includes(["'pm:", 'awaiting-merge', "'"].join(''))], [true, false, false]);
    // The lane grammar's two remaining owners, held equal here (the only file that imports both): the signature's
    // alternation and the opener's lane-word lists. `coordinator` is the one lane that signs and has no mailbox.
    const signatureLanes = (/^\^\(\(\?:([^()]*)\)\)\(/u.exec(SEAT_SIGNATURE_LINE.source)?.[1] ?? '').split('|');
    t('⭐ the lane grammar is ONE set: the signature\'s kinds are the opener\'s kinds plus `epic`, its bare words the opener\'s bare lanes plus `coordinator` — a lane added to one side alone reds here', [signatureLanes.filter((a) => a.includes(':')).map((a) => a.slice(0, a.indexOf(':'))).sort(), signatureLanes.filter((a) => !a.includes(':')).sort(), signatureLanes.length], [[...mailboxOpen.SEAT_LANE_KINDS, SEAT_EPIC_KIND].sort(), [...mailboxOpen.SEAT_BARE_LANES, 'coordinator'].sort(), mailboxOpen.SEAT_LANE_KINDS.length + 1 + mailboxOpen.SEAT_BARE_LANES.length + 1]);
    const corpus = ['', sig('domain:server#2'), `\n\n  ${sig('domain:engine-core#3')}\r\nbody`, `body\n${sig('triage#1')}`, sig('security#1'), 'epic:#27293#1 · sunhaolin · session_017xRBcVBKAFk1ntXSjvPt7U', 'domain:server#0 · os-pm · session_01SharedSeatSess', 'domain:server#2 · os-pm · cse_01SharedSeatSess'];
    t('signedSeatOf reads every body as readSignatureLine does', corpus.map(signedSeatOf), corpus.map((b) => { const r = readSignatureLine(b); return r ? seatIdOf(r.lane, r.seat) : null; }));
  }

  battery('a seat named by its account: `LANE@ACCOUNT` is a row of its own, read by lane AND account beside `LANE#N` (ruling record 7249169754)');
  {
    const NOW = '2026-11-02T04:00:00Z';
    const R = 'objectstack-ai/objectstack';
    const fresh = '2026-11-02T03:00:00Z'; // 1 h before NOW
    const sig = (laneSeat, account) => `${laneSeat} · ${account} · session_01AccountSeatSess`;
    const named = seat('[PM seat] repo:objectstack@OS-Bill — 🟢 os-bill · area:fleet');
    t('⭐ the title `LANE@ACCOUNT`: lane, the seat mark `@account` (lower-cased), the lane\'s repo — ⛔ never seat 1, and its account is no board', [named.lane, named.seat, named.repo, named.status, named.account], ['repo:objectstack', '@os-bill', 'objectstack-ai/objectstack', 'seated', 'os-bill']);
    t('…on a `domain:` lane and a bare lane too, while a board suffix written after a space is still a board and still seat 1', [seat('[PM seat] domain:ui@os-bill — 🟢 os-bill').seat, seat('[PM seat] domain:ui@os-bill — 🟢 os-bill').repo, seat('[PM seat] l2-review@os-bill — 🟢 os-bill').lane, seat('[PM seat] l2-review@os-bill — 🟢 os-bill').seat, ui.seat, ui.repo], ['@os-bill', 'objectstack-ai/objectstack', 'l2-review', '@os-bill', 5, 'objectstack-ai/objectui']);
    // Seat 1 is vacant with its old `#1` traces standing; os-bill's seat and os-elon's are named by their accounts.
    const snap = (comments = [], pulls = []) => ({ repos: { [R]: { seats: [
      { number: 500, title: '[PM seat] repo:objectstack@os-elon — 🟢 os-elon', body: '', labels: ['pm:seat'], assignees: ['os-elon'], updated_at: '2026-10-30T00:00:00Z' },
      { number: 400, title: '[PM seat] repo:objectstack@os-bill — 🟢 os-bill', body: '', labels: ['pm:seat'], assignees: ['os-bill'], updated_at: '2026-10-30T00:00:00Z' },
      { number: 100, title: '[PM seat] repo:objectstack — ⏳ vacant', body: '', labels: ['pm:seat'], assignees: [], updated_at: '2026-10-30T00:00:00Z' },
      { number: 200, title: '[PM seat] repo:objectstack · seat 2 — 🟢 os-pm', body: '', labels: ['pm:seat'], assignees: ['os-pm'], updated_at: '2026-10-30T00:00:00Z' },
    ], dispatched: [], rulings: [], pulls, comments: {}, recentComments: comments } } });
    const rowOf = (s, post) => buildRows(s, { now: NOW }).find((r) => r.post === post);
    t('the rows order the numbered seats by number, then the seats named by an account, by name', buildRows(snap(), { now: NOW }).map((r) => r.seat), [1, 2, '@os-bill', '@os-elon']);
    t('⭐ a comment signed `LANE@ACCOUNT` is that seat\'s trace — and ⛔ not account Y\'s seat of the same lane, nor a numbered seat\'s', (() => { const s = snap([{ body: sig('repo:objectstack@os-bill', 'os-bill'), updated_at: fresh }]); return [rowOf(s, 400).lastActivity, rowOf(s, 500).lastActivity, rowOf(s, 100).lastActivity, rowOf(s, 200).lastActivity]; })(), [fresh, '2026-10-30T00:00:00Z', '2026-10-30T00:00:00Z', '2026-10-30T00:00:00Z']);
    t('⛔ account X signing account Y\'s seat signs nothing: no seat reads the trace', (() => { const s = snap([{ body: sig('repo:objectstack@os-bill', 'os-elon'), updated_at: fresh }]); return [rowOf(s, 400).lastActivity, rowOf(s, 500).lastActivity]; })(), ['2026-10-30T00:00:00Z', '2026-10-30T00:00:00Z']);
    t('⭐ CONTROL — a `#1` comment by the vacant seat still reads as seat 1\'s, whoever signed it: ⛔ not as that login\'s account seat', (() => { const s = snap([{ body: sig('repo:objectstack#1', 'os-elon'), updated_at: fresh }]); return [rowOf(s, 100).lastActivity, rowOf(s, 500).lastActivity, signedSeatOf(sig('repo:objectstack#1', 'os-elon')), signedSeatOf(sig('repo:objectstack@os-elon', 'os-elon'))]; })(), [fresh, '2026-10-30T00:00:00Z', 'repo:objectstack#1', 'repo:objectstack@os-elon']);
    t('⭐ the mailbox column by lane AND account: the account seat\'s own mailbox, read off the body line or the head, and never seat 1\'s nor another account\'s', (() => { const s = snap([], [{ number: 601, state: 'open', head: { ref: 'claude/project-thread-1' }, body: 'Mailbox-of: repo:objectstack@os-bill · os-bill', labels: ['pm:mailbox'], updated_at: fresh }, { number: 602, state: 'open', head: { ref: 'mailbox/os-elon/repo-objectstack_os-elon-0' }, body: '', labels: ['pm:mailbox'], updated_at: fresh }, { number: 603, state: 'open', head: { ref: 'mailbox/os-old/repo-objectstack-1' }, body: 'Mailbox-of: repo:objectstack#1 · os-old', labels: ['pm:mailbox'], updated_at: fresh }]); return [400, 500, 100, 200].map((post) => rowOf(s, post).mailbox.map((m) => m.number)); })(), [[601], [602], [603], []]);
    t('⭐ an L2 seat named by its account holds its own claims\' pulls, under either lane word — ONE seat, keyed `l2-review@account` (`review` and `l2-review` are one lane), ⛔ never a numbered review seat\'s', [...reviewClaims({ repos: { r: { pulls: [{ number: 1, state: 'open', head: { sha: 'a'.repeat(40) } }], recentComments: ['l2-review@os-bill', 'review@os-bill', 'l2-review#2'].map((laneSeat) => ({ issue_url: 'x/issues/1', created_at: NOW, body: `${sig(laneSeat, 'os-bill')}\n\nContract-review-claim: session_01AccountSeatSess · head ${'a'.repeat(40)} · ${NOW}` })) } } }, { now: NOW }).entries()].map(([k, v]) => `${k}=${v.map((x) => x.number)}`), ['l2-review@os-bill=1,1', 'l2-review#2=1']);
    // A retired number and the account seat it became (`seat-numbers.mjs`): os-bill's post was seat 7 before its rename.
    const T7 = [{ lane: 'repo:objectstack', number: 7, account: 'os-bill' }, { lane: 'review', number: 2, account: 'os-bill' }];
    t('⭐ after a rename the seat\'s old `#7` comment, signed by its account, is its own trace; ⛔ an EARLIER holder\'s `#7` comment is not, and a vacant seat\'s `#1` comment by the same account stays seat 1\'s — with no row the old comment lifts nothing', (() => { const own = snap([{ body: sig('repo:objectstack#7', 'os-bill'), updated_at: fresh }]); const earlier = snap([{ body: sig('repo:objectstack#7', 'os-old'), updated_at: fresh }]); const vacant = snap([{ body: sig('repo:objectstack#1', 'os-bill'), updated_at: fresh }]); return [withSeatNumbers(T7, () => rowOf(own, 400).lastActivity), withSeatNumbers(T7, () => rowOf(earlier, 400).lastActivity), withSeatNumbers(T7, () => [rowOf(vacant, 400).lastActivity, rowOf(vacant, 100).lastActivity]), withSeatNumbers([], () => rowOf(own, 400).lastActivity)]; })(), [fresh, '2026-10-30T00:00:00Z', ['2026-10-30T00:00:00Z', fresh], '2026-10-30T00:00:00Z']);
    t('⭐ the mailbox it opened as seat 7 stays on its row; ⛔ an EARLIER holder\'s seat-7 mailbox does not — it is flagged on no row, never hidden — and with no row neither is read', (() => { const s = snap([], [{ number: 611, state: 'open', head: { ref: 'mailbox/os-bill/repo-objectstack-7' }, body: 'Mailbox-of: repo:objectstack#7 · os-bill', labels: ['pm:mailbox'], updated_at: fresh }, { number: 612, state: 'open', head: { ref: 'mailbox/os-old/repo-objectstack-7' }, body: 'Mailbox-of: repo:objectstack#7 · os-old', labels: ['pm:mailbox'], updated_at: fresh }]); const flagged = () => unassignedMailboxes(s, buildRows(s, { now: NOW })).map((m) => m.ref.number); return [withSeatNumbers(T7, () => rowOf(s, 400).mailbox.map((m) => m.number)), withSeatNumbers(T7, flagged), withSeatNumbers([], () => rowOf(s, 400).mailbox.map((m) => m.number)), withSeatNumbers([], flagged)]; })(), [[611], [612], [], [611, 612]]);
    t('⭐ an L2 seat\'s old `review#2` claim, signed by its account, is held by its account seat; ⛔ signed by an earlier holder it stays seat 2\'s', withSeatNumbers(T7, () => [...reviewClaims({ repos: { r: { pulls: [{ number: 1, state: 'open', head: { sha: 'a'.repeat(40) } }], recentComments: [['review#2', 'os-bill'], ['review#2', 'os-old']].map(([laneSeat, account]) => ({ issue_url: 'x/issues/1', created_at: NOW, body: `${sig(laneSeat, account)}\n\nContract-review-claim: session_01AccountSeatSess · head ${'a'.repeat(40)} · ${NOW}` })) } } }, { now: NOW }).entries()].map(([k, v]) => `${k}=${v.map((x) => x.number)}`)), ['l2-review@os-bill=1', 'review#2=1']);
    t('⭐ an epic seat named by its account is that epic\'s seat, matched by its own slug under its own login; the numbered epic seat reads as before', [...epicSeatsHeld(`${SEAT_EPIC_KIND}:#27293`, [{ slug: 'epic-27293_sunhaolin-0', login: 'sunhaolin' }, { slug: 'epic-27293-2', login: 'os-x' }, { slug: 'epic-27293_other-0', login: 'sunhaolin' }])], [['@sunhaolin', 'sunhaolin'], [2, 'os-x']]);
    t('the rendered seat cell prints an account mark in a code span — ⛔ never a loose `@login`, which an issue body turns into a mention', (() => { const line = renderBody(buildRows(snap(), { now: NOW }), { now: NOW, repos: [R] }).split('\n').find((l) => l.includes('/issues/400)')); return [line.includes('[`@os-bill`](https://github.com/objectstack-ai/objectstack/issues/400)'), / @os-/.test(line)]; })(), [true, false]);
  }

  battery('the rendered body: marker, columns, footer, determinism');
  const body = renderBody(rows, { now: fixture.now, repos: Object.keys(fixture.repos).sort(), session: 'cse_01ABC', inboxes: inboxTotals(fixture) });
  t('the body opens with the marker', body.split('\n')[0], ROSTER_MARKER);
  t('the header names the eleven columns', body.includes('| repo | lane | seat | account | in flight | awaiting ruling | awaiting merge | awaiting landing | wall note | last activity | mailbox PR |'), true);
  t('⭐ the inbox line spells both halves in the ruled words, apart and never summed', body.includes('决策卡 2 · 待您审合 PR 1'), true);
  t('…and a render handed no inbox totals prints no inbox line rather than a wrong one', renderBody(rows, { now: fixture.now, repos: Object.keys(fixture.repos).sort() }).includes('待您审合 PR'), false);
  t('one table row per seat post', body.split('\n').filter((l) => /^\| (?:hotcrm|objectstack|objectui) \|/.test(l)).length, rows.length);
  t('the footer names the generation time and each read', [body.includes(`Generated ${fixture.now}`), body.includes('`GET /repos/objectstack-ai/hotcrm/issues?state=open&labels=pm:seat`')], [true, true]);
  t('the suspected wall is spelled in the row', body.includes(`⚠️ ${SUSPECTED_WALL}`), true);
  t('a shared seat reads = seat N in the in-flight cell', body.includes('| = seat 1 |'), true);
  t('⭐ a review row renders its claimed pull in the in-flight cell, never `= seat N`', body.includes('| objectstack | review | [1](https://github.com/objectstack-ai/objectstack/issues/25500) | 🟢 `os-zhuang` | objectstack#25433 | — | — | — | — |'), true);
  t('the mailboxes on no seat row are flagged under the table, each with its owner and why', (() => {
    const flagged = renderBody(rows, { now: fixture.now, repos: Object.keys(fixture.repos).sort(), unassigned: unassignedMailboxes(fixture, rows) });
    return [flagged.includes('⚠️ 3 mailbox PR(s) on no seat row'), flagged.includes('objectstack#25395 (os-sales: legacy per-login, names no seat)'), flagged.includes('objectstack#25396 (domain:spec#5 · os-tesla: no seat post or epic parent carries this seat)'), body.includes('on no seat row')];
  })(), [true, true, true, false]);
  t('an epic row renders its lane, its parent card as the seat link, its seat holder or `? —`, and the summary counts it', [body.includes('| objectstack | epic:#27293 | [1](https://github.com/objectstack-ai/objectstack/issues/27293) | 🟢 `sunhaolin` |'), body.includes('| objectstack | epic:#26676 | [1](https://github.com/objectstack-ai/objectstack/issues/26676) | ? — |'), body.includes(`${rows.length} seat rows (4 epic) ·`)], [true, true, true]);
  t('the attribution footer closes the body', body.endsWith('\n\n---\n_Generated by [Claude Code](https://claude.ai/code/session_01ABC)_'), true);
  const shuffled = { ...fixture, repos: Object.fromEntries(Object.entries(fixture.repos).reverse().map(([k, v]) => [k, { ...v, seats: [...v.seats].reverse() }])) };
  t('the same facts in another read order render the same body', renderBody(buildRows(shuffled, { now: fixture.now }), { now: fixture.now, repos: Object.keys(fixture.repos).sort() }), renderBody(rows, { now: fixture.now, repos: Object.keys(fixture.repos).sort() }));

  battery('refusing to overwrite what is not the roster');
  const iss = (o) => ({ state: 'open', labels: [{ name: 'tracking' }], body: '', ...o });
  t('an empty open tracking issue may be written', writeRefusal(iss({}), 1), null);
  t('a body this script wrote may be rewritten', writeRefusal(iss({ body: `${ROSTER_MARKER}\n# old` }), 1), null);
  t('a hand-written body is refused', /roster marker/.test(writeRefusal(iss({ body: 'A real card.' }), 1)), true);
  t('an issue without tracking is refused', /not labelled/.test(writeRefusal(iss({ labels: [] }), 1)), true);
  t('a closed issue or a pull is refused', [/is closed/.test(writeRefusal(iss({ state: 'closed' }), 1)), /pull request/.test(writeRefusal(iss({ pull_request: {} }), 1))], [true, true]);
  t('the write is one issue_patch the relay validator accepts', (() => {
    const p = planWrite({ board: DEFAULT_BOARD, issue: 7, body });
    return [p.actions.length, p.actions[0].op, Object.keys(p.actions[0]).sort(), p.errors];
  })(), [1, 'issue_patch', ['body', 'issue', 'op'], []]);

  battery('a repository that does not answer: read on, name it, keep its rows');
  {
    const A = 'objectstack-ai/objectstack';
    const B = 'objectstack-ai/hoterp';
    const C = 'objectstack-ai/mobile';
    const NOW = '2027-01-02T08:00:00Z';
    const OLD = '2027-01-01T08:00:00Z';
    const post = (number, title, at = NOW) => ({ number, title, state: 'open', body: '', labels: [{ name: 'pm:seat' }], assignees: [], updated_at: at });
    const world = () => ({
      [A]: { 'pm:seat': [post(1, '[PM seat] repo:objectstack@os-a — 🟢 os-a'), post(2, '[PM seat] repo:hoterp@os-c — 🟢 os-c')] },
      [B]: { 'pm:seat': [post(3, '[PM seat] repo:hoterp@os-b — 🟢 os-b')] },
      [C]: { 'pm:seat': [post(4, '[PM seat] repo:mobile@os-d — 🟢 os-d')] },
    });
    // `fail` answers an error for a path, or nothing; `roster` is the body of issue 9 on A.
    const reader = ({ boards = world(), fail = () => null, roster = '', about = {} } = {}) => {
      const asked = [];
      const get = (path) => {
        asked.push(path);
        const error = fail(path);
        if (error) return { ok: false, error };
        if (path === `/repos/${A}/issues/9`) return { ok: true, value: { number: 9, state: 'open', labels: [{ name: ROSTER_LABEL }], body: roster } };
        const [, name, rest] = /^\/repos\/([^/]+\/[^/]+)(?:\/(.*))?$/.exec(path);
        const repo = Object.keys(boards).find((b) => b.toLowerCase() === name.toLowerCase());
        if (rest === undefined) return { ok: true, value: name in about ? about[name] : { private: false } };
        const query = new URLSearchParams(rest.split('?')[1]);
        return { ok: true, value: boards[repo]?.[query.get('labels') ?? rest.split('?')[0]] ?? [] };
      };
      return { get, asked };
    };
    const down = (repo, why = 'gh: this session has no access, and a long advice on what to do about it. (HTTP 404)') => (path) => (`${path}/`.startsWith(`/repos/${repo}/`) ? why : null);
    const exec = async (args, r) => {
      const out = [];
      const err = [];
      const sent = [];
      const { log, error } = console;
      console.log = (x) => out.push(x);
      console.error = (x) => err.push(x);
      try {
        const code = await main([...args, '--now', NOW], { env: {}, get: r.get, send: (plan) => (sent.push(plan), EXIT_OK) });
        return { code, out: out.join('\n'), err: err.join('\n'), sent, body: sent[0]?.actions[0].body ?? null };
      } finally {
        Object.assign(console, { log, error });
      }
    };
    const all = ['--repos', [A, B, C].join(',')];
    const rowsOf = (text) => String(text).split('\n').filter((l) => ROW_SHAPE.test(l));
    const boardsOf = (text) => rowsOf(text).map((l) => ROW_SHAPE.exec(l)[2]);

    const { GOVERNED_REPOS } = await import('./check-governed-merges.mjs');
    t('⭐ the default is every governed repository but those named as holding no seat post', [...DEFAULT_REPOS, ...Object.keys(REPOS_WITHOUT_POSTS)].sort(), GOVERNED_REPOS.map((r) => r.slug).sort());

    const whole = await exec(all, reader());
    t('CONTROL: every repository answers — exit 0, every row, no word on a gap', [whole.code, boardsOf(whole.out), whole.out.includes('Not read'), whole.err], [EXIT_OK, [B, A, C, A], false, '']);

    const gap = reader({ fail: down(B) });
    const printed = await exec(all, gap);
    t('⭐ a repository that does not answer does not end the run: the one after it is read and printed', [boardsOf(printed.out).includes(A), boardsOf(printed.out).includes(C), boardsOf(printed.out).includes(B)], [true, true, false]);
    t('⭐ the gap is named with its reason, in the table and beside it, and the exit is INCOMPLETE', [printed.code, printed.out.includes(`Not read by this run: ${B} (HTTP 404)`), printed.err.includes(B), printed.out.includes(`GET /repos/${B}/`)], [EXIT_INCOMPLETE, true, true, false]);
    t('a repository that did not answer is asked once, not for every list', gap.asked.filter((p) => p.startsWith(`/repos/${B}/`)).length, 1);
    const jsonGap = await exec([...all, '--json'], reader({ fail: down(B) }));
    t('--json carries the gap and the same exit', [jsonGap.code, JSON.parse(jsonGap.out).unread], [EXIT_INCOMPLETE, [{ repo: B, why: 'HTTP 404' }]]);
    t('⛔ a seat whose own repository was not read never shows an empty card cell as none', [rowsOf(printed.out).find((l) => l.includes('/issues/2)')).split(' | ').slice(4, 8), rowsOf(whole.out).find((l) => l.includes('/issues/2)')).split(' | ').slice(4, 8)], [Array(4).fill('not read'), Array(4).fill('—')]);

    const half = reader({ fail: (path) => (path.startsWith(`/repos/${B}/issues/comments`) ? 'HTTP 502' : null) });
    const late = reader({
      boards: { ...world(), [B]: { ...world()[B], 'pm:dispatched': [{ number: 30, labels: [], assignees: [] }], pulls: [{ number: 31, state: 'open', body: 'Fixes #30', head: { ref: 'claude/x' }, labels: [] }] } },
      fail: (path) => (path.startsWith(`/repos/${B}/issues/31/comments`) ? 'HTTP 502' : null),
    });
    t('⛔ a repository that fails halfway, or at a pull\'s comments, is left out whole', [half, late].map((r) => { const s = readLive([A, B], { since: OLD, get: r.get }); return [Object.keys(s.repos), s.unread]; }), Array(2).fill([[A], { [B]: 'HTTP 502' }]));
    const none = await exec([...all, '--write', '9'], reader({ fail: (path) => (path.endsWith('/issues/9') ? null : 'HTTP 401') }));
    t('⛔ no repository answered: exit 3, no table, nothing sent', [none.code, none.out, none.sent.length, none.err.includes('no repository answered')], [EXIT_PREREQUISITE, '', 0, true]);

    const before = whole.out.replace(`Generated ${NOW} by`, `Generated ${OLD} by`);
    const oldB = rowsOf(before).find((l) => ROW_SHAPE.exec(l)[2] === B);
    const wrote = await exec([...all, '--write', '9'], reader({ fail: down(B), roster: before }));
    const keptB = rowsOf(wrote.body).filter((l) => ROW_SHAPE.exec(l)[2] === B);
    t('⭐ --write keeps the row of a repository it could not read: one row, as it stood, marked with the time of the run that read it', [wrote.code, keptB], [EXIT_OK, [oldB.replace('| hoterp |', `| hoterp ${KEPT_ROW_MARK} ${OLD} |`)]]);
    t('⭐ …and names the repository, its reason and the rows kept, in the body and in the answer', [wrote.body, wrote.out].map((x) => x.includes(`${B} (HTTP 404; 1 earlier row(s) kept as they were)`)), [true, true]);
    const again = await exec([...all, '--write', '9'], reader({ fail: down(B), roster: wrote.body }));
    const narrow = await exec(['--repos', A, '--write', '9'], reader({ roster: before }));
    t('a second run keeps the row with its first time; a repository `--repos` does not name keeps its rows too', [rowsOf(again.body).filter((l) => ROW_SHAPE.exec(l)[2] === B), boardsOf(narrow.body).filter((r) => r !== A).sort(), narrow.body.includes(`${C} (not asked for by \`--repos\`; 1 earlier row(s) kept as they were)`)], [keptB, [B, C], true]);
    const healed = await exec([...all, '--write', '9'], reader({ roster: wrote.body }));
    const gone = await exec([...all, '--write', '9'], reader({ boards: { ...world(), [B]: {} }, roster: wrote.body }));
    t('once the repository answers, its kept row goes: the fresh one stands alone, or none where the post is closed', [rowsOf(healed.body).filter((l) => ROW_SHAPE.exec(l)[2] === B), healed.body.includes('Not read'), boardsOf(gone.body).includes(B)], [[oldB], false, false]);
    const first = await exec([...all, '--write', '9'], reader({ fail: down(B) }));
    const stale = Object.fromEntries(Object.entries(world()).map(([r, b]) => [r, { 'pm:seat': b['pm:seat'].map((p) => ({ ...p, updated_at: OLD })) }]));
    const quiet = [await exec(all, reader({ boards: stale })), await exec(all, reader({ boards: stale, fail: down(B) }))];
    t('⛔ a quiet seat whose own repository was not read is not 疑似撞墙: its work there is unseen', quiet.map((r) => rowsOf(r.out).find((l) => l.includes('/issues/2)')).includes(SUSPECTED_WALL)), [true, false]);
    const cased = await exec(['--repos', 'objectstack-ai/ObjectStack', '--write', '9'], reader({ roster: before }));
    t('⛔ a repository named in another case is the same one: its old rows do not stand beside the fresh ones', boardsOf(cased.body).map((r) => r.toLowerCase()).sort(), [B, C, A, A]);

    const PRIVATE = 'private: name it in `--repos` to write its rows';
    const hidden = reader({ roster: before, about: { [B]: { private: true }, [C]: {} } });
    const byDefault = await exec(['--write', '9'], hidden);
    t('⛔ --write without --repos leaves a private repository out, and one that does not say; each is named, and no list of either is read', [byDefault.code, byDefault.body.includes(`${B} (${PRIVATE}; 1 earlier row(s) kept as they were)`), byDefault.body.includes(`${C} (its answer does not say whether it is private; 1 earlier row(s) kept as they were)`), hidden.asked.filter((p) => p.startsWith(`/repos/${B}/`) || p.startsWith(`/repos/${C}/`))], [EXIT_OK, true, true, []]);
    const downAbout = await exec(['--write', '9'], reader({ fail: (path) => (path === `/repos/${B}` ? 'HTTP 404' : null) }));
    t('…as is one whose own answer fails; a printed table reads it, being no public text', [downAbout.body.includes(`${B} (HTTP 404; no earlier row to keep)`), boardsOf((await exec([], reader({ about: { [B]: { private: true } } }))).out).includes(B)], [true, true]);
    const byName = await exec([...all, '--write', '9'], reader({ about: { [B]: { private: true } } }));
    t('named in `--repos`, a private repository is written; the command in the footer of a default run names none', [boardsOf(byName.body).includes(B), byName.body.includes('fleet-roster.mjs --repos '), byDefault.body.includes('fleet-roster.mjs --repos ')], [true, true, false]);
    t('a repository with no earlier row is named as such, never left out without a word', first.body.includes(`${B} (HTTP 404; no earlier row to keep)`), true);
  }

  battery('paging: a three-page read through the loop equals the slurped array');
  {
    const slurped = [0, 1, 2].map((n) => Array.from({ length: n < 2 ? PER_PAGE : 37 }, (_, i) => ({ number: n * PER_PAGE + i + 1 })));
    const asked = [];
    const get = (path) => {
      asked.push(path);
      const page = Number(new URLSearchParams(path.split('?')[1]).get('page'));
      return { ok: true, value: slurped[page - 1] ?? [] };
    };
    const read = readAllPages('/repos/o/r/issues?state=open&labels=pm%3Aseat&per_page=100', { get });
    t('three pages read = the --slurp array, flattened', [read.ok, read.value], [true, slurped.flat()]);
    t('pages 1..3 asked, per_page kept once, other keys kept, stop at the short page', asked, [1, 2, 3].map((n) => `/repos/o/r/issues?state=open&labels=pm%3Aseat&per_page=100&page=${n}`));
    const exact = [];
    t('an exact multiple of per_page reads one empty page and stops', [readAllPages('/x', { get: (p) => (exact.push(p), { ok: true, value: exact.length === 1 ? slurped[0] : [] }) }).value.length, exact.length], [PER_PAGE, 2]);
    t('a failed page or a non-list page is an error, never a partial list', [readAllPages('/x', { get: () => ({ ok: false, error: 'boom' }) }), readAllPages('/x', { get: () => ({ ok: true, value: { message: 'x' } }) }).ok], [{ ok: false, error: 'boom' }, false]);
  }

  battery('the health rule text: every phrase --health is built from is in the file that writes it');
  for (const [path, phrases] of Object.entries(HEALTH_RULE_FILES)) {
    let text = '';
    try {
      text = readFileSync(join(REPO_ROOT, path), 'utf8');
    } catch (e) {
      text = `could not be read (${e.code ?? e.message}) — moved or split?`;
    }
    t(`⭐ ${path.split('/').pop()} still says what --health encodes`, phrases.filter((p) => !text.includes(p)), []);
  }
  t('the labels --health counts are the ones the rule line names', [QUEUE_LABEL, GOVERNED_PR_AWAITING_MERGE_LABEL, P0_LABEL].every((l) => HEALTH_RULE_FILES['.claude/skills/pm-dispatch/references/seat-lifecycle.md'].join('\n').includes(`\`${l}\``)), true);

  battery('--health: five indicators off one walk, every count checked, every gap named');
  {
    const OS = 'objectstack-ai/objectstack';
    const CRM = 'objectstack-ai/hotcrm';
    const CLOUD = 'objectstack-ai/cloud';
    // The fixture file holds no cloud board; the second release board is added here, read by its platform count alone.
    const H = { ...fixture.health, repos: { ...fixture.health.repos, [CLOUD]: { totals: { p0: 4 } } } };
    const nowMs = Date.parse(H.now);
    const withRepo = (repo, over) => ({ ...H, repos: { ...H.repos, [repo]: { ...H.repos[repo], ...over } } });
    const run = (health, repos = Object.keys(fixture.health.repos), extra = {}) => readHealth(repos, { get: healthFixtureGet(health), nowMs, ...extra });
    const h = await run(H);
    const two = await run(H, [OS, CRM]);
    t('⭐ 可派发库存: open pm:queue with no assignee, per repo and total — the trend is never a number', [h.inventory.total, h.inventory.perRepo.map((x) => x.n), h.inventory.trend], [3, [2, 1], null]);
    t('⭐ 决策箱: decision cards and awaiting-merge pulls counted apart by inboxTotals, never summed', [h.inbox.decisionCards, h.inbox.awaitingMergePulls, Object.keys(h.inbox)], [3, 1, ['decisionCards', 'awaitingMergePulls', 'downstream']]);
    t('⭐ the Blocked-by: reverse read, computed now: a body line, a cross-repo line and a pm:blocked thread line each name their decision card', h.inbox.downstream, [{ card: `${OS}#104`, dependents: [`${OS}#105`, `${CRM}#12`] }, { card: `${OS}#107`, dependents: [`${OS}#106`] }]);
    t('finding: the bare label count with its median age; a held card (label changed) is not in it', [h.findings.total, h.findings.medianAgeHours], [2, 36]);
    const { classify } = await import('./first-touch-sweep.mjs');
    const sweepBare = H.repos[OS].issues.filter((i) => classify(i, { repo: OS, nowMs }).includes(1)).map((i) => `${OS}#${i.number}`);
    t('⭐ 裸卡 is first-touch-sweep ① off the sweep\'s own walk — imported, never re-spelled — with its median age and ④ apart', [h.bare.cards, h.bare.cards, h.bare.medianAgeHours, h.bare.ungraded], [sweepBare, [`${OS}#108`, `${OS}#109`, `${OS}#110`], 24, 1]);
    t('⭐ 发版阻塞: open priority:p0 summed over the two release boards, the main repo and cloud — a p0 on another repo read (hotcrm holds one) is not in it', [RELEASE_BOARD_REPOS, h.releaseBlockers.total, h.releaseBlockers.perRepo, H.repos[CRM].issues.filter(HEALTH_COUNTS.p0.of).length], [[OS, CLOUD], 5, [{ repo: OS, n: 1, via: 'walk' }, { repo: CLOUD, n: 4, via: 'count' }], 1]);
    const bothWalked = await run(withRepo(CLOUD, { issues: [{ number: 1, created_at: H.now, labels: [{ name: P0_LABEL }] }], totals: {} }), [OS, CLOUD]);
    const crmOnly = await run(H, [CRM]);
    t('--repos never changes the set: both boards walked, or neither walked, the same two are summed', [bothWalked.gaps, bothWalked.releaseBlockers.perRepo, crmOnly.gaps, crmOnly.releaseBlockers.perRepo], [[], [{ repo: OS, n: 1, via: 'walk' }, { repo: CLOUD, n: 1, via: 'walk' }], [], [{ repo: OS, n: 1, via: 'count' }, { repo: CLOUD, n: 4, via: 'count' }]]);
    const noCloud = await run(fixture.health, [OS, CRM]);
    const partialBoard = await run(withRepo(CLOUD, {}), [OS, CRM], { get: (p) => { const r = healthFixtureGet(H)(p); return p.includes(encodeURIComponent(`repo:${CLOUD} `)) && r.ok ? { ok: true, value: { ...r.value, incomplete_results: true } } : r; } });
    t('⭐ a release board that does not answer is a named gap and prints UNREAD: INCOMPLETE, exit 4, never a sum that reads whole', [healthExit(noCloud), noCloud.gaps, noCloud.releaseBlockers.perRepo.map((x) => x.n), /^5 [^\n]*cloud UNREAD\); zero means both boards are empty[^\n]*INCOMPLETE run/m.test(renderHealth(noCloud, { now: H.now })), partialBoard.gaps, judgeHealth([], { nowMs }).gaps], [EXIT_INCOMPLETE, [`${CLOUD} (release board): the platform count of open ${P0_LABEL} did not answer (HTTP 422)`], [1, null], true, [`${CLOUD} (release board): the platform count of open ${P0_LABEL} answered incomplete_results`], [`${OS} (release board): open ${P0_LABEL} was not read`, `${CLOUD} (release board): open ${P0_LABEL} was not read`]]);
    t('⭐ an unreadable repo is a named gap: INCOMPLETE, exit 4, never a clean number', [healthExit(h), h.gaps.some((g) => g.startsWith('objectstack-ai/objectui could not be read') && g.includes('HTTP 403')), renderHealth(h, { now: H.now }).includes('COMPLETE — five')], [EXIT_INCOMPLETE, true, false]);
    t('the repos that answer, read alone, are COMPLETE, exit 0', [healthExit(two), two.gaps, renderHealth(two, { now: H.now }).split('\n').at(-1).startsWith('fleet-roster --health COMPLETE')], [EXIT_OK, [], true]);
    const queueGap = await run(withRepo(OS, { totals: { queue: 5 } }), [OS, CRM]);
    t('⭐ a label count the platform disagrees with is a gap naming both numbers', [healthExit(queueGap), queueGap.gaps], [EXIT_INCOMPLETE, [`${OS}: queue: the walk holds 2 and the platform counts 5`]]);
    const openGap = await run(withRepo(OS, { totals: { open: 99 } }), [OS, CRM]);
    t('⭐ a walk shorter than the platform\'s open count is a gap, read from the sweep\'s own check', [healthExit(openGap), openGap.gaps.length === 1 && openGap.gaps[0].includes('the walk returned 13 open issue(s) and the platform counts 99')], [EXIT_INCOMPLETE, true]);
    const threadGap = await run(withRepo(OS, { comments: { 105: [], 106: null } }), [OS, CRM]);
    t('⭐ an unreadable pm:blocked thread is a gap, and its comment-borne line is not read', [healthExit(threadGap), threadGap.gaps.some((g) => g.includes("#106's thread could not be read")), threadGap.inbox.downstream.map((d) => d.card)], [EXIT_INCOMPLETE, true, [`${OS}#104`]]);
    const mergeGap = await run(withRepo(OS, { totals: { merge: 2 } }), [OS, CRM]);
    t('an awaiting-merge listing shorter than the platform count is a gap', mergeGap.gaps, [`${OS}: awaiting-merge pulls: listed 1 and the platform counts 2`]);
    const partial = (p) => { const r = healthFixtureGet(H)(p); return p.includes(encodeURIComponent('label:pm:awaiting-merge')) && r.ok ? { ok: true, value: { ...r.value, incomplete_results: true } } : r; };
    const mergePartial = await readHealth([OS], { get: partial, nowMs });
    t('⭐ an awaiting-merge listing answered incomplete_results is a gap, as the four label counts are', mergePartial.gaps, [`${OS}: awaiting-merge pulls: the platform listing answered incomplete_results`]);
    const blind = await readHealth([OS], { get: healthFixtureGet(H), nowMs, sweepFn: async () => ({ enumerated: 5, pages: 1, totalCount: 5, complete: true, why: [], found: { 1: [], 4: [] } }) });
    t('⭐ a sweep walk this reader did not keep is a gap: no indicator is read off rows it never saw', [healthExit(blind), blind.gaps.some((g) => g.includes('the sweep enumerated 5 open issue(s) and this reader kept 0'))], [EXIT_INCOMPLETE, true]);
    const none = await run({ ...H, repos: { 'objectstack-ai/objectui': null } });
    t('no repository answering is CAN\'T READ, exit 3, no indicator read', [healthExit(none), renderHealth(none, { now: H.now }).includes("CAN'T READ")], [EXIT_PREREQUISITE, true]);
    const noneText = renderHealth(none, { now: H.now });
    t('⭐ a CAN\'T READ run prints no indicator line — no `0 ()`, no "every board read is empty" — and an INCOMPLETE run marks each of the five', [noneText.includes('0 ()'), noneText.includes('every board read is empty'), /^[1-5] /m.test(noneText), renderHealth(h, { now: H.now }).split('\n').filter((l) => /^[1-5] /.test(l) && l.endsWith('(gaps below)')).length, renderHealth(two, { now: H.now }).includes('INCOMPLETE run')], [false, false, false, 5, false]);
    const text = renderHealth(h, { now: H.now });
    t('⭐ every run names the legs it cannot read, and the trend reads "unread", never a number', [HEALTH_UNREAD_LEGS.every((l) => text.includes(l)), /可派发库存 — [^\n]*trend unread/.test(text)], [true, true]);
    t('⭐ the repo set of 发版阻塞 is read, not an unread leg: no leg names the repo count, the window leg stays', [HEALTH_UNREAD_LEGS.length, HEALTH_UNREAD_LEGS.filter((l) => /仓|board/.test(l)), HEALTH_UNREAD_LEGS.filter((l) => l.includes('窗内')).length], [4, [], 1]);
    t('the five indicator lines print in the rule\'s order, the two inboxes apart', ['1 可派发库存', '2 决策箱 — 决策卡 3 · 待您审合 PR 1', '3 finding — 2 open', '4 裸卡 — 3 bare', '5 发版阻塞 — open priority:p0 issues summed over the two release boards, the main repo and cloud: 5 (objectstack 1 · cloud 4 (platform count alone: outside --repos)); zero means both boards are empty'].map((s) => text.includes(s)), [true, true, true, true, true]);
    const waits = [];
    const paced = pacedSearch((p) => ({ ok: true, value: p }), (ms) => waits.push(ms));
    ['/search/issues?q=a', '/repos/o/r/issues?page=1', '/search/issues?q=b'].forEach(paced);
    t('live search reads are spaced, and only search reads', [waits.length, waits.every((w) => w > 0 && w <= SEARCH_SPACING_MS)], [1, true]);
    const limited = [];
    let calls = 0;
    const once = pacedSearch(() => (++calls === 1 ? { ok: false, error: 'gh: You have exceeded a secondary rate limit. (HTTP 403)' } : { ok: true, value: 1 }), (ms) => limited.push(ms));
    const always = pacedSearch(() => ({ ok: false, error: 'You have exceeded a secondary rate limit (HTTP 403)' }), () => {});
    t('⭐ a secondary-limit refusal is waited and read once more, never twice', [once('/search/issues?q=a').ok, calls, limited.includes(SECONDARY_LIMIT_WAIT_MS), always('/search/issues?q=b').ok], [true, 2, true, false]);
    t('median: odd, even and empty', [median([3, 1, 2]), median([4, 1, 2, 3]), median([])], [2, 2.5, null]);
    t('--health is read-only: with --write it is a usage error; alone it parses', [parseArgs(['--health', '--write', '3']).errors.some((e) => e.includes('read-only')), parseArgs(['--health']).errors], [true, []]);
    const hcli = (args) => spawnSync(process.execPath, [SELF_PATH, '--health', ...args], { encoding: 'utf8', env: { ...process.env, PATH: '/nonexistent' } });
    const offline = hcli(['--fixture', FIXTURE_PATH]);
    t('⭐ --health --fixture runs offline (no gh on PATH) and exits 4 on the unreadable fixture repo', [offline.status, offline.stdout.split('\n').filter((l) => /^[1-5] /.test(l)).length], [EXIT_INCOMPLETE, 5]);
    const dir = mkdtempSync(join(tmpdir(), 'fleet-roster-health-'));
    try {
      const withCloud = join(dir, 'with-cloud.json');
      writeFileSync(withCloud, JSON.stringify({ health: H }));
      const jsonRun = hcli(['--fixture', withCloud, '--repos', `${OS},${CRM}`, '--json']);
      let jsonOut = null;
      try {
        jsonOut = JSON.parse(jsonRun.stdout);
      } catch {}
      t('--repos narrows a fixture run; --json carries the exit, every unread leg and both release boards', [jsonRun.status, jsonOut?.exit, jsonOut?.unreadLegs?.length, jsonOut?.releaseBlockers?.perRepo?.map((x) => x.repo)], [EXIT_OK, EXIT_OK, HEALTH_UNREAD_LEGS.length, [OS, CLOUD]]);
      const noHealth = join(dir, 'roster-only.json');
      writeFileSync(noHealth, JSON.stringify({ now: H.now, repos: fixture.repos }));
      t('a fixture with no health section is exit 3, never an empty reading', [hcli(['--fixture', noHealth]).status, hcli(['--write', '3']).status], [EXIT_PREREQUISITE, EXIT_USAGE]);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }

  battery('the CLI: fixture runs offline, usage errors are exit 2');
  const cli = (args) => spawnSync(process.execPath, [SELF_PATH, ...args], { encoding: 'utf8', env: { ...process.env, PATH: '/nonexistent', OS_FLEET_SESSION: '', CLAUDE_CODE_REMOTE_SESSION_ID: '' } });
  const jsonRun = cli(['--fixture', FIXTURE_PATH, '--json']);
  let parsed = null;
  try {
    parsed = JSON.parse(jsonRun.stdout);
  } catch {}
  t('--fixture --json exits 0 with no gh on PATH (nothing reached for)', jsonRun.status, EXIT_OK);
  t('the printed rows are the built rows', parsed?.rows?.length, rows.length);
  t('the printed JSON carries the mailboxes on no seat row', parsed?.unassignedMailboxes?.map((m) => m.ref.number), [25395, 25396, 25398]);
  t('--fixture prints the markdown table', cli(['--fixture', FIXTURE_PATH]).stdout.split('\n')[0], ROSTER_MARKER);
  t('a usage error is exit 2', cli(['--write', 'x']).status, EXIT_USAGE);
  t('a missing fixture is exit 3', cli(['--fixture', join(PM_DIR, 'no-such-fixture.json')]).status, EXIT_PREREQUISITE);

  const floor = [];
  const declared = Object.keys(SELF_TEST_BATTERIES);
  if (declared.length < SELF_TEST_BATTERY_FLOOR) floor.push(`SELF_TEST_BATTERIES declares ${declared.length} batteries, below the pinned ${SELF_TEST_BATTERY_FLOOR}.`);
  for (const [name, count] of seen) if (!declared.includes(name)) floor.push(`battery "${name}" registered ${count} case(s) but is not declared in SELF_TEST_BATTERIES.`);
  for (const name of declared) {
    const count = seen.get(name) ?? 0;
    if (count < SELF_TEST_BATTERIES[name]) floor.push(count === 0 ? `battery "${name}" DID NOT RUN — 0 cases, ${SELF_TEST_BATTERIES[name]} pinned.` : `battery "${name}" registered ${count} case(s), below its floor of ${SELF_TEST_BATTERIES[name]}.`);
  }
  for (const f of floor) console.error(`✗ self-test floor: ${f}`);
  failed += floor.length;
  if (failed > 0) {
    console.error(`\n✗ fleet-roster self-test: ${failed} failure(s) (cases and floor).`);
    return 1;
  }
  const total = [...seen.values()].reduce((a, b) => a + b, 0);
  console.log(`✓ fleet-roster self-test: ${total} cases in ${declared.length} batteries pass.`);
  selfTestReachedVerdict = true;
  return EXIT_OK;
}

if (isEntrypoint(import.meta.url)) {
  const code = await main(process.argv.slice(2));
  if (process.argv.includes('--self-test') && !selfTestReachedVerdict) {
    console.error(
      '\n✗ fleet-roster self-test: selfTest() returned without reaching its verdict, so no success line was\n' +
        'printed. Exiting 0 here would report a self-test that never finished as one that passed.\n',
    );
    process.exit(1);
  }
  process.exit(code);
}
