#!/usr/bin/env node
// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * fold-card — fold one small card into its sweep card as ONE act: append the
 * row, leave the fold comment on the source, close it `duplicate`, read both
 * back. `--return` is the act's inverse for the "returned" ending of the
 * sweep's whole-row rule: strike the row, reopen the source, say why.
 *
 *   node scripts/pm/fold-card.mjs --source=N --target=N --signature='LANE@ACCOUNT · ACCOUNT · SESSION' [--row=TEXT] [--size=XS|S] [--repo=owner/name] [--dry-run] [--json]
 *   node scripts/pm/fold-card.mjs --return --source=N --target=N --signature='…' --reason=TEXT [--repo=owner/name] [--dry-run] [--json]
 *   node scripts/pm/fold-card.mjs --self-test          # offline, a fake board and a fake relay, no network at all
 *
 * ## Why this file exists
 *
 * The sweep rule (fold at first touch, `filing-gate.md` and `triage-duties.md`)
 * asked a seat for three hand writes per card — a body patch on the sweep card,
 * a comment on the source, a close — and queueing the same card cost one. So
 * small cards were queued instead of folded, and one weekly rollover of the
 * sweep cards lost rows. One command makes folding the cheaper act.
 *
 * ## What it refuses, before any write — the classes the sweep never takes
 *
 * The source is read live and refused, every class it hits listed at once,
 * when it is any of (the sweep intake rule, `filing-gate.md`, and the never-
 * fold list of `triage-duties.md`):
 *
 *   - a multi-item bundle: a `review follow-ups of PR #N` or `loose ends`
 *     card, or a body carrying two or more open task items;
 *   - ADR or rule text: a title naming an ADR, a `domain:skills` card, or a
 *     title or body naming a path of the governed register
 *     (`GOVERNED_SURFACES`, imported) — a sweep PR is clean-only;
 *   - a dependency upgrade: the `dependencies` label or a bump / upgrade title;
 *   - a row blocked behind another PR: a `Blocked-by:` line, or a parked state
 *     (`PARKED_STATE_LABELS`, imported);
 *   - p1 (or p0), or no grade at all — the sweep takes p2 and p3;
 *   - wrong data: the phrases a wrong-data card is written in (`WRONG_DATA`);
 *   - security: the `security` label;
 *   - size M and above: the newest `Triage:` audit's `size` decides; with no
 *     audit size, only `--size=XS|S` declared by the folding seat admits it;
 *   - a topic child: a `Source: topic` line or a parent issue;
 *   - a claimed card: an assignee, `pm:dispatched`, a governing or malformed
 *     `Claim:` (`claimGovernance`, imported), or an open PR referencing it
 *     (close-cards' timeline reading, imported; a `pm:mailbox` PR is no hit);
 *   - a card the maintainer filed or graded: a `Source: maintainer` line, a
 *     body opening with no seat signature filed by a person, or a hand-set
 *     grade (label-write's `refuseHandSetGrade`, imported — an unreadable
 *     label history refuses too);
 *   - `needs-user-decision` or `pm:epic`.
 *
 * And, on the target: a target in ANOTHER repository than the source (a row
 * goes to the sweep card of the repository where its fix lands, and a card is
 * filed where its fix lands — a misplaced one moves with `issue-transfer.mjs`
 * first); a target that is closed, not titled `Sweep …`, carries no `## Rows`
 * heading, or whose body opens with no seat signature (the relay refuses an
 * unsigned body edit; the first line is kept, never replaced).
 *
 * ⛔ No flag overrides a class. A refused card stays a card; the sweep is the
 * cheap path for the cards it fits, not a way around the ones it does not.
 *
 * ## The body is appended to, never rewritten — and re-read right before the write
 *
 * The row is one line, `- [ ] #N (pX) TEXT`, inserted after the last list item
 * of the `## Rows` section; every other line stays byte-for-byte. The heading's
 * `(N)` moves by one only when it equals the section's row count before the
 * append (a count that already disagreed is left as found). `--return` changes
 * exactly one line, the source's unticked row, to `- ~~#N (pX) TEXT~~ ·
 * returned: REASON`; a ticked row has shipped and is refused.
 *
 * Seats tick rows on the same body. So the body this act edits is the one read
 * IMMEDIATELY before the stroke is packed, a second read after the plan read,
 * and the row is placed on that copy: a tick written between the two survives.
 * What no reader can close is the window between that re-read and the relay
 * run's PATCH (a minute or so); the read-back below proves every line of the
 * re-read copy is still stored, which is all a read can prove.
 *
 * ## Idempotent — a second run changes nothing and says so
 *
 * The board decides which steps are still owed, never this process's memory:
 * the row (unstruck, for the source) on the target, the newest fold or return
 * comment on the source naming the target, the source's state. A fold whose
 * three facts all stand is exit 0 with `already folded`, nothing sent; a fold
 * left half-done sends only what is missing; a source closed `duplicate` with
 * no row here was folded somewhere else and is refused. `--return` the same way.
 *
 * ## The writes — the fleet-write relay, ONE stroke, signed
 *
 * Every write is one action of ONE `repository_dispatch` packed by
 * `fleet-write/dispatch.mjs` (`packRequest`, `sendFleetWrite`) and executed as
 * `objectstack-fleet[bot]`: `issue_patch` (the target body), `comment` (the
 * source), `labels_remove` (the source's `PM_RESIDUE_LABELS`, the close-time
 * hygiene `sweep-closed-cards.mjs` names), `issue_patch` (the close or the
 * reopen). ⛔ There is no direct REST write here: a route that is not the relay
 * is PREREQUISITE NOT MET (exit 3), judged after the plan read of both cards
 * (reads only) — the tool declares `relayOnly` and carries `relayMissProbe`
 * for `fleet-write/dispatch.mjs`'s no-run conformance. The comments are judged by post-stamped's
 * `judgeBody` (the signature, `{{NOW}}`), and the signature's session must be
 * the relay envelope's. A dispatch that was accepted, or whose answer was lost, is answered by its run alone —
 * no run, no completion: UNCONFIRMED, ⛔ never re-sent. `duplicate_of` is not a
 * relay field, so the fold comment names the target instead.
 *
 * ## Read-back — the board decides
 *
 * After a successful run: the target reads back with the row (or the struck
 * row) and every line the re-read copy held; the source reads closed
 * `duplicate` with no residue label (or open); the comment sent is stored
 * (post-stamped's `pickRelayComment`). Anything else is exit 4.
 *
 * ## Exit codes — capture them BEFORE any pipe
 *
 *   0  folded / returned and read back, or nothing owed (said)
 *   2  usage, or a refusal above; nothing was sent
 *   3  PREREQUISITE NOT MET — no token, a read that did not answer, a route that is not the relay
 *   4  the run succeeded and the board disagrees, or the relay's own read-back measured a body not stored
 *   5  the relay refused the dispatch or the run failed
 *   6  UNCONFIRMED — the dispatch was accepted, or its answer was lost, and no run appeared or none completed;
 *      or the run succeeded and the read-back did not answer. Go READ both cards, ⛔ never re-run blind
 */

import { spawnSync } from 'node:child_process';
import process from 'node:process';
import { fileURLToPath } from 'node:url';

import { isEntrypoint } from '../invoked-as.mjs';
import {
  PARKED_STATE_LABELS,
  PM_RESIDUE_LABELS,
  PROXY_FLAG,
  blockedByTargets,
  claimGovernance,
  hasBlockedByLine,
  proxyRearmPlan,
  readSignatureLine,
  resolveSweepRepo,
  stripSignatureLine,
} from './check-half-states.mjs';
import { GOVERNED_SURFACES } from './check-governed-merges.mjs';
import { prReferences, readThread, readTimeline, walkPages, readCommentsSince } from './close-cards.mjs';
import { exitForResult, packRequest, resolveRoute, sendFleetWrite, unconfirmedText, unsignedEditBodies, editBodyRefusalText } from './fleet-write/dispatch.mjs';
import { refusalText as relayRefusalText } from './fleet-write/validate.mjs';
import { GRADE_EVENT_PAGE_CAP, GRADE_LABEL_PREFIX, labelKey, refuseHandSetGrade } from './label-write.mjs';
import { judgeBody, pickRelayComment, relayAction } from './post-stamped.mjs';

const SELF_PATH = fileURLToPath(import.meta.url);
const API = 'https://api.github.com';
const TOKEN = process.env.GITHUB_TOKEN ?? process.env.GH_TOKEN ?? '';
const PROXY_REARM_GUARD = 'OS_FOLD_CARD_PROXY_REARMED';
const TOOL = 'fold-card';

export const EXIT_OK = 0;
export const EXIT_USAGE = 2;
export const EXIT_PREREQUISITE = 3;
export const EXIT_BOARD_DISAGREES = 4;
export const EXIT_PLATFORM_REFUSAL = 5;
export const EXIT_UNCONFIRMED = 6;

/** A sweep card's title opens with this word (`Sweep · area:data · …`). */
export const SWEEP_TITLE = /^\s*Sweep\b/i;
/** The rows heading, with the optional count it carries. */
export const ROWS_HEADING = /^##\s+Rows\b[^\S\r\n]*(?:\((\d+)\))?[^\S\r\n]*\r?$/;
/** Any markdown heading: the end of the rows section. */
const ANY_HEADING = /^#{1,6}\s/;
/** A list item line. */
const LIST_ITEM = /^\s*[-*]\s/;
/** A row's reference: optional checkbox, optional strike, then `#N`. */
const ROW_REF = /^(\s*)[-*]\s+(?:\[([ xX])\]\s+)?(~~)?#(\d+)\b/;
/** The sizes the sweep admits (`triage-duties.md`: XS/S 合清扫卡准入). */
export const FOLDABLE_SIZES = Object.freeze(['XS', 'S']);
/** The grades the sweep admits. */
export const FOLDABLE_GRADES = Object.freeze(['p2', 'p3']);
/** The opening words of the two comments this tool writes; a reader finds them by these and the target's number. */
export const FOLD_OPENER = 'Closed as folded';
export const RETURN_OPENER = 'Returned from the sweep';
/** The row text cap: one line a reader scans, the source body stays the detail. */
export const MAX_ROW_CHARS = 160;
/** The default row text when none is given: the source title, cut to this. */
export const DEFAULT_ROW_CHARS = 120;
/** The phrases a wrong-data card is written in (filing-gate: 非错数据). Refusing on a phrase is the safe direction. */
export const WRONG_DATA = /\bwrong data\b|\bdata[- ](?:loss|corruption)\b|\bcorrupt(?:s|ed|ing)?\s+(?:data|rows?|records?|values?)\b|\b(?:loses|lost|drops|dropped)\s+(?:user\s+|customer\s+)?(?:data|records?|rows?)\b|错数据|数据错|丢数据/iu;
/** A dependency upgrade's title. */
const DEPENDENCY_TITLE = /^\s*(?:chore|build|fix)\(deps(?:-dev)?\)|\bbump(?:s|ed)?\b|\bupgrade\b.*\b(?:to|from)\s+v?\d|\bdependency\s+(?:upgrade|bump)\b/i;
/** A multi-item bundle's title. */
const BUNDLE_TITLE = /\breview follow-ups? of PR #\d+|\bloose ends\b/i;
/** An open task item. */
const OPEN_TASK = /^\s*[-*]\s+\[ \]\s+\S/gm;
/** The `Source:` value (`filing-gate.md`: maintainer | topic #N | fleet), wherever on a line it is written. */
const SOURCE_LINE = /(?:^|[\s·(])Source:\s*\**\s*(maintainer|topic|fleet)\b/im;
/** The size a triage audit writes after its grade line (`· size XS|S|M|L`). */
const AUDIT_SIZE = /\bsize[:\s]+(XS|S|M|L|XL)\b/;
const TRIAGE_AUDIT = /^\s*Triage:/;

const isInt = (v) => Number.isInteger(v) && v > 0;
const namesOf = (labels) => (Array.isArray(labels) ? labels : []).map((l) => (typeof l === 'string' ? l : l?.name)).filter((n) => typeof n === 'string');
const hasLabel = (card, name) => namesOf(card?.labels).some((n) => labelKey(n) === labelKey(name));
const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const refTo = (n) => new RegExp(`(?<![\\w/&])#${n}(?!\\d)`);

// ---------------------------------------------------------------------------
// The body — pure
// ---------------------------------------------------------------------------

/** One row line. */
export function rowLine({ number, grade, text }) {
  return `- [ ] #${number} (${grade}) ${text}`;
}

/**
 * The rows section of a sweep body: `{ lines, heading, end, rows }` — `heading` the index of the `## Rows` line
 * (or -1), `end` the index one past the section, `rows` its list items with their parsed reference. Pure.
 */
export function rowsSection(body) {
  const lines = String(body ?? '').split('\n');
  const heading = lines.findIndex((l) => ROWS_HEADING.test(l));
  if (heading < 0) return { lines, heading, end: -1, rows: [], count: null };
  let end = lines.length;
  for (let i = heading + 1; i < lines.length; i++) {
    if (ANY_HEADING.test(lines[i])) {
      end = i;
      break;
    }
  }
  const rows = [];
  for (let i = heading + 1; i < end; i++) {
    if (!LIST_ITEM.test(lines[i])) continue;
    const m = ROW_REF.exec(lines[i]);
    rows.push({ index: i, line: lines[i], number: m ? Number(m[4]) : null, ticked: m ? /[xX]/.test(m[2] ?? '') : false, struck: m ? m[3] === '~~' : false });
  }
  const cm = ROWS_HEADING.exec(lines[heading]);
  return { lines, heading, end, rows, count: cm && cm[1] !== undefined ? Number(cm[1]) : null };
}

/** The rows naming card `n`, in body order. Pure. */
export function rowsFor(body, n) {
  return rowsSection(body).rows.filter((r) => r.number === n);
}

/** The live (unstruck) row for `n`, or null — the last one when a body somehow carries two. Pure. */
export function liveRow(body, n) {
  return rowsFor(body, n).filter((r) => !r.struck).at(-1) ?? null;
}

/**
 * The body with `line` appended to its rows section: `{ ok, body, countMoved }`, or `{ ok: false, why }` with no
 * rows heading. Every other line is kept byte-for-byte. Pure.
 */
export function appendRow(body, line) {
  const sec = rowsSection(body);
  if (sec.heading < 0) return { ok: false, why: 'the body carries no `## Rows` heading, so there is no section to append a row to' };
  const lines = [...sec.lines];
  const at = sec.rows.length ? sec.rows.at(-1).index + 1 : sec.heading + 1;
  const cr = lines[sec.heading].endsWith('\r') ? '\r' : '';
  lines.splice(at, 0, `${line}${cr}`);
  let countMoved = false;
  const headingFrom = sec.lines[sec.heading];
  if (sec.count !== null && sec.count === sec.rows.length) {
    lines[sec.heading] = lines[sec.heading].replace(/\((\d+)\)/, `(${sec.count + 1})`);
    countMoved = true;
  }
  return { ok: true, body: lines.join('\n'), countMoved, headingFrom };
}

/**
 * The body with the source's live row struck: `{ ok, body, from, to }`, or `{ ok: false, why }`. Only that one line
 * changes. A ticked row has shipped and is refused. Pure.
 */
export function strikeRow(body, n, reason) {
  const row = liveRow(body, n);
  if (!row) return { ok: false, why: `no live row for #${n} in the rows section` };
  if (row.ticked) return { ok: false, why: `the row for #${n} is ticked — it shipped, so there is nothing to return` };
  const m = /^(\s*)[-*]\s+(?:\[[ xX]\]\s+)?(.*?)(\r?)$/.exec(row.line);
  const to = `${m[1]}- ~~${m[2].trimEnd()}~~ · returned: ${reason}${m[3]}`;
  const lines = rowsSection(body).lines;
  lines[row.index] = to;
  return { ok: true, body: lines.join('\n'), from: row.line, to };
}

/** Every line of `before` (except `except`) still present in `after`, as a multiset. Returns the lines missing. Pure. */
export function linesMissing(before, after, except = []) {
  const pool = new Map();
  for (const l of String(after ?? '').split('\n')) pool.set(l, (pool.get(l) ?? 0) + 1);
  const missing = [];
  for (const l of String(before ?? '').split('\n')) {
    if (except.includes(l)) continue;
    const c = pool.get(l) ?? 0;
    if (c === 0) missing.push(l);
    else pool.set(l, c - 1);
  }
  return missing;
}

// ---------------------------------------------------------------------------
// The source — pure judgement
// ---------------------------------------------------------------------------

/** The source's grade (`p0`…`p3`), `null` when ungraded, or `{ many }` when it carries two. Pure. */
export function gradeOf(card) {
  const grades = namesOf(card?.labels).map(labelKey).filter((n) => n.startsWith(GRADE_LABEL_PREFIX)).map((n) => n.slice(GRADE_LABEL_PREFIX.length));
  if (grades.length === 0) return null;
  if (grades.length > 1) return { many: grades };
  return grades[0];
}

/** The size the newest `Triage:` audit wrote, or null. Pure. */
export function auditSize(comments) {
  let size = null;
  for (const c of Array.isArray(comments) ? comments : []) {
    const body = stripSignatureLine(String(c?.body ?? ''));
    if (!TRIAGE_AUDIT.test(body)) continue;
    const m = AUDIT_SIZE.exec(body);
    if (m) size = m[1];
  }
  return size;
}

/** The governed register's paths named in `text`, by row id. Pure. */
export function governedMentions(text) {
  const hits = [];
  for (const row of GOVERNED_SURFACES) {
    const token = row.prefix ?? row.exact;
    const tail = row.prefix ? '' : '(?![\\w/-])';
    if (new RegExp(`(?<![\\w./-])${esc(token)}${tail}`).test(String(text ?? ''))) hits.push(token);
  }
  return hits;
}

/** The newest of this tool's two comments on the source that names the target: `{ kind, comment }` or null. Pure. */
export function newestMarker(comments, target) {
  let best = null;
  for (const c of Array.isArray(comments) ? comments : []) {
    const body = stripSignatureLine(String(c?.body ?? '')).trimStart();
    const kind = body.startsWith(FOLD_OPENER) ? 'fold' : body.startsWith(RETURN_OPENER) ? 'return' : null;
    if (!kind || !refTo(target).test(body)) continue;
    best = { kind, comment: c };
  }
  return best;
}

/**
 * The shared `Blocked-by` key is case-sensitive; the fold bar is not, so a lowercase `blocked-by:` line
 * still bars a fold. The fold is line-anchored (the shared prefix: indent, one list marker, backtick or
 * bold markers): a mid-line or mid-word `blocked-by` is left as written.
 */
export function foldBlockedByKey(body) {
  return String(body ?? '').replace(/^([ \t]*(?:[-*][ \t]+)?(?:(?:`|\*\*)[ \t]*)*)blocked-by/gim, '$1Blocked-by');
}

/**
 * Every barred class the source hits, as `{ cls, why }` rows — empty when it may be folded. Pure over the reads:
 * `comments` the whole thread, `events` the label events (null when unread), `timeline` close-cards'
 * `prReferences` answer (null when unread), `declaredSize` the seat's `--size`.
 */
export function barredClasses(card, { comments = [], events = null, refs = null, declaredSize = null } = {}) {
  const out = [];
  const add = (cls, why) => out.push({ cls, why });
  const title = String(card?.title ?? '');
  const body = String(card?.body ?? '');
  const text = `${title}\n${body}`;
  if (card?.pull_request) add('pull-request', 'it is a pull request, not a card');
  const tasks = body.match(OPEN_TASK) ?? [];
  if (BUNDLE_TITLE.test(title)) add('multi-item-bundle', `its title reads as a bundle (${BUNDLE_TITLE.exec(title)[0]})`);
  else if (tasks.length >= 2) add('multi-item-bundle', `its body carries ${tasks.length} open task items — one row is one item`);
  const governed = governedMentions(text);
  if (/\bADR\b/.test(title) || hasLabel(card, 'domain:skills') || governed.length) {
    add('adr-or-rule-text', `ADR or rule text — ${[/\bADR\b/.test(title) ? 'the title names an ADR' : null, hasLabel(card, 'domain:skills') ? 'it carries `domain:skills`' : null, governed.length ? `it names governed ${governed.map((g) => `\`${g}\``).join(', ')}` : null].filter(Boolean).join('; ')}; a sweep PR is clean-only`);
  }
  if (hasLabel(card, 'dependencies') || DEPENDENCY_TITLE.test(title)) add('dependency-upgrade', 'a dependency upgrade');
  const parked = namesOf(card?.labels).filter((n) => PARKED_STATE_LABELS.some((p) => labelKey(p) === labelKey(n)));
  const blockedBody = foldBlockedByKey(body);
  if (hasBlockedByLine(blockedBody) || parked.length) add('blocked-behind-pr', `blocked behind other work (${[hasBlockedByLine(blockedBody) ? ['a `Blocked-by:` line', ...blockedByTargets(blockedBody).map((r) => `${r.repo ?? ''}#${r.number}`)].join(' ') : null, ...parked.map((p) => `\`${p}\``)].filter(Boolean).join(', ')})`);
  const grade = gradeOf(card);
  if (grade === null) add('ungraded', 'it carries no `priority:*` grade — the sweep takes p2 and p3, graded');
  else if (typeof grade === 'object') add('ungraded', `it carries two grades (${grade.many.join(', ')})`);
  else if (!FOLDABLE_GRADES.includes(grade)) add('p1', `it is ${grade} — the sweep never takes p0 or p1`);
  if (WRONG_DATA.test(text)) add('wrong-data', `it reads as wrong data ("${WRONG_DATA.exec(text)[0]}")`);
  if (hasLabel(card, 'security')) add('security', 'it carries `security`');
  const size = auditSize(comments);
  if (size !== null && !FOLDABLE_SIZES.includes(size)) add('size-m-plus', `the newest triage audit sizes it ${size}`);
  if (size === null && !FOLDABLE_SIZES.includes(declaredSize)) add('size-m-plus', 'no triage audit records its size and no `--size=XS|S` was declared');
  const source = SOURCE_LINE.exec(body)?.[1]?.toLowerCase() ?? null;
  if (source === 'topic' || card?.parent_issue_url) add('topic-child', `a topic child (${source === 'topic' ? 'a `Source: topic` line' : 'it has a parent issue'})`);
  const holders = (Array.isArray(card?.assignees) ? card.assignees : []).map((a) => a?.login).filter(Boolean);
  const claim = claimGovernance(Array.isArray(comments) ? comments : []);
  const claimed = [
    holders.length ? `assigned to ${holders.join(', ')}` : null,
    hasLabel(card, 'pm:dispatched') ? '`pm:dispatched`' : null,
    claim.governing ? `a \`Claim:\` naming ${claim.governing.branches.join(', ')}` : null,
    claim.malformed ? 'a `Claim:` naming no branch' : null,
    refs === null ? 'its timeline could not be read in full, so an open PR cannot be ruled out' : refs.open.length ? `open PR ${refs.open.map((n) => `#${n}`).join(', ')} references it` : null,
  ].filter(Boolean);
  if (claimed.length) add('claimed', `claimed or in flight: ${claimed.join('; ')}`);
  const unsignedByPerson = readSignatureLine(body) === null && card?.user?.type !== 'Bot';
  const handSet = typeof grade === 'string' ? refuseHandSetGrade({ grades: [`${GRADE_LABEL_PREFIX}${grade}`], events, comments, ref: `#${card?.number}` }) : null;
  if (source === 'maintainer' || unsignedByPerson || handSet) {
    add('maintainer-filed-or-graded', [source === 'maintainer' ? 'a `Source: maintainer` line' : null, unsignedByPerson ? `filed by ${card?.user?.login ?? 'a person'} with no seat signature on its body` : null, handSet ? `its grade is not the fleet's own: ${handSet.split(' — ')[0]}` : null].filter(Boolean).join('; '));
  }
  if (hasLabel(card, 'needs-user-decision')) add('decision', 'it carries `needs-user-decision`');
  if (hasLabel(card, 'pm:epic')) add('epic', 'it is an epic');
  return out;
}

/** Why the target is no sweep card to append to, or null. Pure. */
export function targetRefusal(card) {
  if (!card || card.pull_request) return 'it is not an issue';
  if (card.state !== 'open') return `it is ${card.state ?? 'not open'}`;
  if (!SWEEP_TITLE.test(String(card.title ?? ''))) return `its title does not open with \`Sweep\` (${JSON.stringify(String(card.title ?? '').slice(0, 80))})`;
  if (rowsSection(card.body).heading < 0) return 'its body carries no `## Rows` heading';
  return null;
}

/** The two comments' text, pre-render (`{{NOW}}` is post-stamped's). Pure. */
export function foldCommentText({ signature, repo, target, row }) {
  return `${signature}\n\n${FOLD_OPENER} · {{NOW}} · this card is now a row of #${target}, the sweep card of ${repo}, where its fix lands. It ships with that card's sweep PR and is not dispatched on its own; this body stays the row's detail. The row:\n\n${row}\n\nWritten by \`scripts/pm/fold-card.mjs\`; \`--return\` reopens it.\n`;
}
export function returnCommentText({ signature, target, reason }) {
  return `${signature}\n\n${RETURN_OPENER} · {{NOW}} · this card's row on #${target} is struck and the card is reopened: ${reason}\n\nWritten by \`scripts/pm/fold-card.mjs --return\`.\n`;
}

// ---------------------------------------------------------------------------
// Options — pure
// ---------------------------------------------------------------------------

export function parseArgs(argv) {
  const o = { mode: 'fold', repo: null, source: null, target: null, targetRepo: null, signature: null, row: null, size: null, reason: null, dryRun: false, json: false, selfTest: false, help: false, unknown: [], errors: [] };
  for (const arg of argv) {
    const m = /^--([a-z-]+)(?:=(.*))?$/s.exec(arg);
    if (!m) {
      o.unknown.push(arg);
      continue;
    }
    const [, k, v] = m;
    if (v === undefined) {
      if (k === 'return') o.mode = 'return';
      else if (k === 'dry-run') o.dryRun = true;
      else if (k === 'json') o.json = true;
      else if (k === 'self-test') o.selfTest = true;
      else if (k === 'help') o.help = true;
      else o.unknown.push(arg);
      continue;
    }
    if (k === 'repo') o.repo = v;
    else if (k === 'source') o.source = /^#?(\d+)$/.test(v) ? Number(v.replace('#', '')) : NaN;
    else if (k === 'target') {
      const t = /^(?:([\w.-]+\/[\w.-]+))?#?(\d+)$/.exec(v);
      o.target = t ? Number(t[2]) : NaN;
      o.targetRepo = t?.[1] ?? null;
    } else if (k === 'signature') o.signature = v;
    else if (k === 'row') o.row = v;
    else if (k === 'size') o.size = v.toUpperCase();
    else if (k === 'reason') o.reason = v;
    else o.unknown.push(arg);
  }
  return o;
}

/** The plan the CLI's options make, or its refusals — before any read. Pure. */
export function planFrom(o, env = {}) {
  const errors = [];
  const sweep = resolveSweepRepo(env);
  const repo = o.repo ?? sweep.repo;
  if (!/^[\w.-]+\/[\w.-]+$/.test(repo)) errors.push(`--repo must be owner/name (got ${JSON.stringify(repo)})`);
  if (!isInt(o.source)) errors.push('--source=N is required: the card to fold (or return)');
  if (!isInt(o.target)) errors.push('--target=N is required: the sweep card');
  if (isInt(o.source) && o.source === o.target) errors.push('--source and --target name the same card');
  const targetRepo = o.targetRepo ?? repo;
  if (targetRepo.toLowerCase() !== String(repo).toLowerCase()) {
    errors.push(`the target ${targetRepo}#${o.target} is in another repository than the source ${repo}#${o.source} — a row goes to the sweep card of the repository where its fix lands, and a card lives where its fix lands (move a misplaced card with scripts/pm/issue-transfer.mjs first)`);
  }
  const sig = readSignatureLine(String(o.signature ?? ''));
  if (!sig) errors.push('--signature is required and must be ONE seat signature line, `LANE@ACCOUNT · ACCOUNT · SESSION` — it opens every comment this act writes');
  for (const [k, v] of [['row', o.row], ['reason', o.reason]]) {
    if (v === null) continue;
    if (/[\r\n]/.test(v)) errors.push(`--${k} must be one line`);
    if (/[`$]/.test(v)) errors.push(`--${k} carries a backtick or a dollar sign: the shell had its turn on it before this program did — write it without them`);
    if (v.trim() === '') errors.push(`--${k} is empty`);
    if (v.length > MAX_ROW_CHARS) errors.push(`--${k} is ${v.length} characters; at most ${MAX_ROW_CHARS} — the source body stays the detail`);
  }
  if (o.mode === 'return') {
    if (o.reason === null) errors.push('--return needs --reason=TEXT: why the row is returned (the whole-row rule: returned with the reason)');
    if (o.row !== null || o.size !== null) errors.push('--row and --size belong to a fold, not to --return');
  } else {
    if (o.reason !== null) errors.push('--reason belongs to --return');
    if (o.size !== null && !['XS', 'S', 'M', 'L', 'XL'].includes(o.size)) errors.push('--size is one of XS, S (M and above never fold)');
  }
  return { ok: errors.length === 0, errors, mode: o.mode, repo, source: o.source, target: o.target, signature: o.signature, sig, row: o.row, size: o.size, reason: o.reason, dryRun: o.dryRun };
}

// ---------------------------------------------------------------------------
// The act
// ---------------------------------------------------------------------------

async function readJson(path, deps = {}) {
  const token = deps.token ?? TOKEN;
  try {
    const res = await (deps.fetch ?? fetch)(`${API}${path}`, { headers: { accept: 'application/vnd.github+json', ...(token ? { authorization: `Bearer ${token}` } : {}) } });
    const rate = res.headers.get('x-ratelimit-remaining');
    let json = null;
    try {
      json = await res.json();
    } catch {
      json = null;
    }
    return { status: res.status, json, rateRemaining: rate === null ? null : Number(rate), detail: typeof json?.message === 'string' ? json.message : '' };
  } catch (err) {
    return { status: 0, json: null, rateRemaining: null, detail: err?.message ?? 'no answer' };
  }
}

/**
 * Fold (or return) as the plan says. Returns `{ exitCode, lines, owed, actions, summary }`; never throws on a status.
 * `deps`: `fetch`, `token`, `route`, `send`, `now`, `env` — the self-test's doors.
 */
export async function runFold(plan, deps = {}) {
  const lines = [];
  const say = (l) => lines.push(l);
  const now = deps.now ?? Date.now;
  const done = (exitCode, extra = {}) => ({ exitCode, lines, ...extra });
  const call = (path) => readJson(path, deps);
  const S = plan.source;
  const T = plan.target;
  const base = (n) => `/repos/${plan.repo}/issues/${n}`;

  if (!(deps.token ?? TOKEN)) {
    say(`✗ ${TOOL}: PREREQUISITE NOT MET — no GITHUB_TOKEN / GH_TOKEN in the environment. Nothing was sent.`);
    return done(EXIT_PREREQUISITE);
  }
  const route = deps.route ?? (await resolveRoute(deps.env ?? process.env));
  if (route.error) {
    say(`✗ ${TOOL}: PREREQUISITE NOT MET — ${route.error} Nothing was sent.`);
    return done(EXIT_PREREQUISITE);
  }

  // ── the plan read ──────────────────────────────────────────────────────────
  const [src, tgt] = [await call(base(S)), await call(base(T))];
  for (const [n, r] of [[S, src], [T, tgt]]) {
    if (r.status !== 200 || !r.json) {
      say(`✗ ${TOOL}: PREREQUISITE NOT MET — GET ${base(n)} → HTTP ${r.status}${r.detail ? ` (${r.detail})` : ''}. Nothing was sent.`);
      return done(EXIT_PREREQUISITE);
    }
  }
  // The route is judged after the plan read (two GETs, never a write), as rerun-failed's is after its fences: the
  // relay-only control of fleet-write/dispatch.mjs's no-run conformance reads those reads as its live recorder.
  if (route.transport !== 'dispatch') {
    say(`✗ ${TOOL}: PREREQUISITE NOT MET — the route is ${route.transport} (${route.reason}). This tool writes through the fleet-write relay only, as objectstack-fleet[bot]; there is no direct write here. Run it where the relay route resolves (OS_FLEET_TRANSPORT=dispatch with this seat's OS_FLEET_SESSION). Nothing was sent.`);
    return done(EXIT_PREREQUISITE);
  }
  say(`  ${TOOL}: transport dispatch — ${route.reason}`);
  if (plan.sig.session !== route.session) {
    say(`✗ ${TOOL}: REFUSED — the signature names ${plan.sig.session}, and the relay envelope carries ${route.session}. A comment signed for another session is not this act's. Nothing was sent.`);
    return done(EXIT_USAGE);
  }
  const source = src.json;
  const target = tgt.json;
  const tRefusal = targetRefusal(target);
  if (tRefusal) {
    say(`✗ ${TOOL}: REFUSED — #${T} is no sweep card to write a row on: ${tRefusal}. Nothing was sent.`);
    return done(EXIT_USAGE);
  }
  const thread = await readThread(call, base(S));
  if (!thread.ok) {
    say(`✗ ${TOOL}: PREREQUISITE NOT MET — #${S}'s comments could not be read in full (${thread.reason}). Nothing was sent.`);
    return done(EXIT_PREREQUISITE);
  }
  const comments = thread.events;
  const marker = newestMarker(comments, T);
  const owed = [];
  let row = null;

  if (plan.mode === 'fold') {
    const live = liveRow(target.body, S);
    const closedDup = source.state === 'closed' && source.state_reason === 'duplicate';
    if (source.state === 'closed' && !closedDup) {
      say(`✗ ${TOOL}: REFUSED — #${S} is closed (${source.state_reason ?? 'no reason'}); only an open card folds. Nothing was sent.`);
      return done(EXIT_USAGE);
    }
    if (closedDup && !live) {
      say(`✗ ${TOOL}: REFUSED — #${S} is already closed as duplicate and #${T} carries no row for it: it was folded elsewhere. READ it; nothing was sent.`);
      return done(EXIT_USAGE);
    }
    if (source.state === 'open') {
      const events = await walkPages(call, (p) => `${base(S)}/events?per_page=100&page=${p}`, { cap: GRADE_EVENT_PAGE_CAP });
      const timeline = await readTimeline(call, base(S));
      const barred = barredClasses(source, { comments, events: events.ok ? events.events : null, refs: timeline.ok ? prReferences(timeline.events) : null, declaredSize: plan.size });
      if (barred.length) {
        say(`✗ ${TOOL}: REFUSED — #${S} is not a sweep row (${barred.length} class${barred.length === 1 ? '' : 'es'}):`);
        for (const b of barred) say(`  - [${b.cls}] ${b.why}`);
        say('  It stays a card. Nothing was sent.');
        return done(EXIT_USAGE, { barred });
      }
    }
    const grade = gradeOf(source);
    const text = plan.row ?? String(source.title ?? '').replace(/\s+/g, ' ').trim().slice(0, DEFAULT_ROW_CHARS);
    row = live ? live.line.replace(/\r$/, '') : rowLine({ number: S, grade: typeof grade === 'string' ? grade : 'p?', text });
    if (!live) owed.push('append');
    if (marker?.kind !== 'fold') owed.push('comment');
    const residue = namesOf(source.labels).filter((n) => PM_RESIDUE_LABELS.some((r) => labelKey(r) === labelKey(n)));
    if (residue.length) owed.push('strip');
    if (source.state === 'open') owed.push('close');
    if (owed.length === 0) {
      say(`✓ ${TOOL}: #${S} is already folded into #${T} — the row stands, the fold comment ${marker.comment.html_url ?? marker.comment.id} stands, the card is closed duplicate. Nothing changed; nothing was sent.`);
      return done(EXIT_OK, { owed, summary: { mode: plan.mode, source: S, target: T, noop: true } });
    }
    plan.residue = residue;
  } else {
    const all = rowsFor(target.body, S);
    if (all.length === 0) {
      say(`✗ ${TOOL}: REFUSED — #${T} carries no row for #${S}, so there is nothing to return. Nothing was sent.`);
      return done(EXIT_USAGE);
    }
    const live = liveRow(target.body, S);
    if (live?.ticked) {
      say(`✗ ${TOOL}: REFUSED — #${S}'s row on #${T} is ticked: it shipped, so there is nothing to return. Nothing was sent.`);
      return done(EXIT_USAGE);
    }
    if (live) owed.push('strike');
    if (source.state !== 'open') owed.push('reopen');
    if (marker?.kind !== 'return') owed.push('comment');
    if (owed.length === 0) {
      say(`✓ ${TOOL}: #${S} is already returned from #${T} — the row is struck, the card is open, the return comment stands. Nothing changed; nothing was sent.`);
      return done(EXIT_OK, { owed, summary: { mode: plan.mode, source: S, target: T, noop: true } });
    }
  }

  // ── the comment, judged by post-stamped before anything is packed ─────────
  let comment = null;
  if (owed.includes('comment')) {
    const raw = plan.mode === 'fold' ? foldCommentText({ signature: plan.signature, repo: plan.repo, target: T, row }) : returnCommentText({ signature: plan.signature, target: T, reason: plan.reason });
    const judged = judgeBody(raw, { mode: 'comment', onNotice: say }, now(), TOOL);
    if (!judged.ok) {
      say(judged.text, '  Nothing was sent.');
      return done(EXIT_USAGE);
    }
    comment = judged.rendered.body;
  }

  // ── the re-read: the body edited is the one read right before the stroke ─
  let edit = null;
  if (owed.includes('append') || owed.includes('strike')) {
    const again = await call(base(T));
    if (again.status !== 200 || !again.json) {
      say(`✗ ${TOOL}: PREREQUISITE NOT MET — the re-read of #${T} right before the write answered HTTP ${again.status}${again.detail ? ` (${again.detail})` : ''}. Nothing was sent.`);
      return done(EXIT_PREREQUISITE);
    }
    const fresh = String(again.json.body ?? '');
    if (fresh !== String(target.body ?? '')) say(`  ${TOOL}: #${T}'s body changed since the plan read — the row is placed on the re-read copy, so that edit is kept.`);
    const again2 = targetRefusal(again.json);
    if (again2) {
      say(`✗ ${TOOL}: REFUSED — on the re-read, #${T} is no sweep card to write a row on: ${again2}. Nothing was sent.`);
      return done(EXIT_USAGE);
    }
    if (plan.mode === 'fold') {
      const now2 = liveRow(fresh, S);
      if (now2) {
        say(`  ${TOOL}: the re-read of #${T} already carries #${S}'s row — not appended again.`);
        owed.splice(owed.indexOf('append'), 1);
        row = now2.line.replace(/\r$/, '');
      } else {
        const a = appendRow(fresh, row);
        if (!a.ok) {
          say(`✗ ${TOOL}: REFUSED — ${a.why}. Nothing was sent.`);
          return done(EXIT_USAGE);
        }
        edit = { before: fresh, after: a.body, line: row, except: a.countMoved ? [a.headingFrom] : [] };
      }
    } else {
      const s = strikeRow(fresh, S, plan.reason);
      if (!s.ok) {
        say(`✗ ${TOOL}: REFUSED — on the re-read, ${s.why}. Nothing was sent.`);
        return done(EXIT_USAGE);
      }
      edit = { before: fresh, after: s.body, line: s.to.replace(/\r$/, ''), except: [s.from] };
    }
  }

  // ── the stroke ─────────────────────────────────────────────────────────────
  const actions = [];
  if (edit) actions.push({ op: 'issue_patch', issue: T, body: edit.after });
  if (plan.mode === 'fold') {
    if (comment) actions.push(relayAction({ mode: 'comment', number: S }, comment));
    if (owed.includes('strip')) actions.push({ op: 'labels_remove', issue: S, labels: plan.residue });
    if (owed.includes('close')) actions.push({ op: 'issue_patch', issue: S, state: 'closed', state_reason: 'duplicate' });
  } else {
    if (owed.includes('reopen')) actions.push({ op: 'issue_patch', issue: S, state: 'open', state_reason: 'reopened' });
    if (comment) actions.push(relayAction({ mode: 'comment', number: S }, comment));
  }
  const unsigned = unsignedEditBodies(actions);
  if (unsigned.length) {
    for (const u of unsigned) say(editBodyRefusalText(u));
    say(`  #${T}'s body opens with no seat signature; this act keeps the first line and never writes one for another seat. Nothing was sent.`);
    return done(EXIT_USAGE);
  }
  const packed = packRequest({ repo: plan.repo, session: route.session, actions, now });
  if (!packed.ok) {
    say(relayRefusalText(packed.errors), '  Nothing was sent.');
    return done(EXIT_USAGE);
  }
  say(`  ${TOOL}: owed ${owed.join(' → ')}; ONE stroke of ${actions.length} action(s): ${actions.map((a) => `${a.op} #${a.issue}`).join(', ')}.`);
  if (plan.dryRun) {
    if (edit) say(`  ${TOOL}: DRY RUN — the row line: ${edit.line}`);
    say(`✓ ${TOOL}: DRY RUN — nothing was sent.`);
    return done(EXIT_OK, { owed, actions, summary: { mode: plan.mode, source: S, target: T, dryRun: true, owed } });
  }
  const dispatchedAt = now();
  const sent = await (deps.send ?? sendFleetWrite)(packed.payload, { token: deps.token ?? TOKEN, log: (l) => say(`  ${l}`) });
  if (!sent.ok) {
    if (sent.state === 'no-run' || sent.state === 'timeout') {
      say(unconfirmedText(sent, TOOL));
      return done(EXIT_UNCONFIRMED, { owed, actions });
    }
    say(`✗ ${TOOL}: relay ${sent.state === 'refused' ? 'REFUSED the dispatch' : sent.state === 'unverified' ? 'run UNVERIFIED' : 'run FAILED'} — ${sent.detail}${sent.run?.url ? ` ${sent.run.url}` : ''}. ⛔ Not retried: go READ #${S} and #${T}; a re-run reads the board and sends only what is still owed.`);
    return done(exitForResult(sent), { owed, actions });
  }

  // ── read-back: the board decides ───────────────────────────────────────────
  const disagree = [];
  const backT = await call(base(T));
  const backS = await call(base(S));
  if (backT.status !== 200 || backS.status !== 200) {
    say(`✗ ${TOOL}: UNCONFIRMED — the run succeeded and the read-back did not answer (#${T} HTTP ${backT.status}, #${S} HTTP ${backS.status}). Go READ both; ⛔ do not re-run blind.`);
    return done(EXIT_UNCONFIRMED, { owed, actions });
  }
  const storedT = String(backT.json?.body ?? '');
  if (plan.mode === 'fold' && !liveRow(storedT, S)) disagree.push(`#${T} carries no live row for #${S}`);
  if (plan.mode === 'return' && liveRow(storedT, S)) disagree.push(`#${T} still carries #${S}'s row unstruck`);
  if (edit) {
    const missing = linesMissing(edit.before, storedT, edit.except);
    if (missing.length) disagree.push(`#${T} lost ${missing.length} line(s) of the re-read copy, first: ${JSON.stringify(missing[0].slice(0, 120))}`);
  }
  const s = backS.json ?? {};
  if (plan.mode === 'fold') {
    if (!(s.state === 'closed' && s.state_reason === 'duplicate')) disagree.push(`#${S} reads ${s.state}/${s.state_reason ?? 'none'}, not closed/duplicate`);
    const left = namesOf(s.labels).filter((n) => PM_RESIDUE_LABELS.some((r) => labelKey(r) === labelKey(n)));
    if (left.length) disagree.push(`#${S} still carries ${left.join(', ')}`);
  } else if (s.state !== 'open') disagree.push(`#${S} reads ${s.state}, not open`);
  let stored = null;
  if (comment) {
    const tail = await readCommentsSince(call, base(S), dispatchedAt - 60_000);
    stored = tail.ok ? pickRelayComment(tail.events, comment, dispatchedAt) : null;
    if (!stored) disagree.push(`#${S} shows no comment created since the dispatch storing the ${plan.mode} comment sent`);
  }
  if (disagree.length) {
    say(`✗ ${TOOL}: the run ${sent.run?.url ?? sent.run?.id ?? ''} succeeded and the board disagrees:`);
    for (const d of disagree) say(`  - ${d}`);
    say(`  ⛔ Not re-sent: READ #${S} and #${T}. Exit ${EXIT_BOARD_DISAGREES}.`);
    return done(EXIT_BOARD_DISAGREES, { owed, actions, disagree });
  }
  const verb = plan.mode === 'fold' ? `folded into #${T}` : `returned from #${T}`;
  say(`✓ ${TOOL}: #${S} ${verb} and read back — row: ${edit?.line ?? row ?? '(unchanged)'}${stored ? ` · comment ${stored.html_url ?? stored.id}` : ''} · #${S} ${s.state}${s.state_reason ? `/${s.state_reason}` : ''}.`);
  return done(EXIT_OK, { owed, actions, summary: { mode: plan.mode, source: S, target: T, owed, row: edit?.line ?? row, comment: stored?.html_url ?? null, run: sent.run?.url ?? null } });
}

/** This tool's op has no direct path: the no-run conformance's control expects a refusal, not a write (dispatch.mjs header). */
export const relayOnly = true;

/**
 * The no-run conformance probe — `fleet-write/dispatch.mjs`'s header names the contract and its self-test drives it:
 * ONE fold through `runFold`, the real path, against the offline fake board, on the route and the sender the
 * conformance hands in. Answers the exit, every request that left this process directly (`METHOD /path` — reads
 * only, by construction), and what the tool printed.
 */
export async function relayMissProbe({ route, send }) {
  const board = fakeBoard();
  const calls = [];
  const read = boardFetch(board);
  const fetchImpl = async (url, init = {}) => {
    calls.push(`${init.method ?? 'GET'} ${new URL(url).pathname}`);
    return read(url, init);
  };
  const session = route?.session ?? SESSION;
  const plan = planFrom(parseArgs(['--source=7', '--target=50', `--signature=repo:objectstack@os-support-ai · os-support-ai · ${session}`]), {});
  const res = await runFold(plan, { fetch: fetchImpl, token: 'fake-token', route, send, now: () => board.clock });
  return { exit: res.exitCode, calls, text: res.lines.join('\n') };
}

// ---------------------------------------------------------------------------
// Self-test — offline: a fake board behind `fetch`, a fake relay behind `send`
// ---------------------------------------------------------------------------

let selfTestReachedVerdict = false;

const SELF_TEST_BATTERIES = Object.freeze({
  'append: one row after the last list item of the Rows section, the count moved only when it agreed, every other line byte-for-byte; the fold packs row → comment → strip → close as ONE stroke and reads both cards back': 9,
  'refusal of each barred class: bundle, ADR or rule text, dependency upgrade, blocked, p1 and ungraded, wrong data, security, size M+ and unrecorded, topic child, claimed (assignee, dispatched, claim, open PR, unread timeline), maintainer-filed or graded, decision, epic — and nothing sent': 23,
  'the target: another repository, a non-sweep card, a closed card, no Rows heading, an unsigned body — each refused before any write': 6,
  'idempotence: a folded card changes nothing and says so; a half-done fold sends only the steps still owed; a card folded elsewhere is refused': 5,
  'the stale-body re-read: a tick a seat writes between the plan read and the write survives in the body sent and is proved stored': 3,
  '--return: strike the one row, reopen, comment; a ticked row and a missing row refused; a returned card changes nothing; a re-fold after a return appends a fresh row': 8,
  'the relay only: a direct route, a session mismatch, a refused dispatch, a failed run and an UNCONFIRMED run each stop with their exit, nothing re-sent; the read-back catching a board that disagrees is exit 4': 10,
  'usage: the options refused before any read': 7,
});
const SELF_TEST_BATTERY_FLOOR = 8;

const SESSION = 'session_01AAAAAAAAAAAAAAAAAAAAAA';
const SIG = `repo:objectstack@os-support-ai · os-support-ai · ${SESSION}`;
const REPO = 'objectstack-ai/objectstack';
const SWEEP_BODY = [
  'triage@hotlong · hotlong · session_01QQQQQQQQQQQQQQQQQQQQQQ',
  '',
  'Filing gate: maintainer-directed.',
  '',
  '## Rows (2)',
  '- [ ] #101 (p3) docs: a first row',
  '- [ ] #102 (p2) a second row',
  '',
].join('\n');

function fakeBoard(overrides = {}) {
  const cards = new Map();
  const card = (n, extra = {}) => ({ number: n, title: `Card ${n}`, body: `${SIG}\n\nA small fix in one file.\n`, state: 'open', state_reason: null, labels: [{ name: 'priority:p3' }, { name: 'pm:queue' }, { name: 'area:data' }], assignees: [], user: { login: 'objectstack-fleet[bot]', type: 'Bot' }, html_url: `https://github.test/${REPO}/issues/${n}`, ...extra });
  cards.set(7, card(7, { title: 'datasource: a stale door comment' }));
  cards.set(50, card(50, { title: 'Sweep · area:data · week of 2026-12-01', body: SWEEP_BODY, labels: [{ name: 'priority:p2' }] }));
  const board = {
    cards,
    comments: new Map([[7, [{ id: 1, body: `${SIG}\n\nTriage: lands in area:data · Task · p3 · pm:queue · size S`, created_at: '2026-12-01T00:00:00Z', html_url: 'c1' }]]]),
    events: new Map([[7, [{ event: 'labeled', label: { name: 'priority:p3' }, actor: { login: 'objectstack-fleet[bot]', type: 'Bot' }, performed_via_github_app: { slug: 'objectstack-fleet' }, created_at: '2026-12-01T00:00:00Z' }]]]),
    timeline: new Map(),
    gets: new Map(),
    onGet: null,
    unread: new Set(),
    clock: Date.parse('2026-12-08T10:00:00Z'),
    nextId: 1000,
  };
  for (const [n, patch] of Object.entries(overrides.cards ?? {})) cards.set(Number(n), { ...(cards.get(Number(n)) ?? card(Number(n))), ...patch });
  return board;
}

function boardFetch(board) {
  return async (url) => {
    const u = new URL(url);
    const m = /^\/repos\/[^/]+\/[^/]+\/issues\/(\d+)(?:\/(comments|events|timeline))?$/.exec(u.pathname);
    const send = (status, json) => new Response(JSON.stringify(json), { status, headers: { 'content-type': 'application/json', 'x-ratelimit-remaining': '4999' } });
    if (!m) return send(404, { message: 'Not Found' });
    const n = Number(m[1]);
    const key = `${n}/${m[2] ?? 'card'}`;
    if (board.unread.has(key)) return send(500, { message: 'boom' });
    if (Number(u.searchParams.get('page') ?? '1') > 1) return send(200, []);
    if (!m[2]) {
      board.gets.set(n, (board.gets.get(n) ?? 0) + 1);
      if (board.onGet) board.onGet(n, board.gets.get(n), board);
      const c = board.cards.get(n);
      return c ? send(200, structuredClone(c)) : send(404, { message: 'Not Found' });
    }
    if (m[2] === 'comments') {
      const since = u.searchParams.get('since');
      const rows = (board.comments.get(n) ?? []).filter((c) => !since || Date.parse(c.created_at) >= Date.parse(since));
      return send(200, rows);
    }
    return send(200, (m[2] === 'events' ? board.events : board.timeline).get(n) ?? []);
  };
}

/** A relay that applies the stroke to the board and answers like `sendFleetWrite`. */
function fakeRelay(board, { state = 'success', drop = null } = {}) {
  const calls = [];
  const send = async (payload) => {
    calls.push(payload);
    if (state !== 'success') return { state, ok: false, detail: `fake ${state}`, run: { id: 9, url: 'https://github.test/run/9' }, status: state === 'refused' ? 422 : 204, verdict: state === 'refused' ? 'refusal' : 'ok', requestId: payload.request_id, startMs: 1, ceilingMs: 1 };
    for (const a of payload.actions) {
      if (drop === a.op) continue;
      const c = board.cards.get(a.issue);
      if (a.op === 'issue_patch') {
        if ('body' in a) c.body = a.body;
        if ('state' in a) {
          c.state = a.state;
          c.state_reason = a.state_reason ?? null;
        }
      } else if (a.op === 'comment') {
        const list = board.comments.get(a.issue) ?? [];
        list.push({ id: board.nextId++, body: a.body, created_at: new Date(board.clock).toISOString(), html_url: `https://github.test/c/${board.nextId}` });
        board.comments.set(a.issue, list);
      } else if (a.op === 'labels_remove') {
        c.labels = c.labels.filter((l) => !a.labels.some((x) => labelKey(x) === labelKey(l.name)));
      }
    }
    return { state: 'success', ok: true, run: { id: 8, url: 'https://github.test/run/8' }, detail: 'conclusion success' };
  };
  return { send, calls };
}

const ROUTE = Object.freeze({ transport: 'dispatch', session: SESSION, reason: 'fake relay route' });

function planOf(extra = {}) {
  const o = parseArgs([`--source=7`, `--target=50`, `--signature=${SIG}`, ...(extra.argv ?? [])]);
  return planFrom(o, {});
}

async function act(board, argv = [], { route = ROUTE, relay = null } = {}) {
  const r = relay ?? fakeRelay(board);
  const plan = planOf({ argv });
  if (!plan.ok) return { exitCode: -1, lines: plan.errors, calls: r.calls };
  const res = await runFold(plan, { fetch: boardFetch(board), token: 'fake-token', route, send: r.send, now: () => board.clock });
  return { ...res, calls: r.calls, text: res.lines.join('\n') };
}

export async function selfTest() {
  let failed = 0;
  const batterySeen = new Map();
  let current = null;
  const battery = (name) => {
    current = name;
  };
  const t = (label, got, want) => {
    batterySeen.set(current, (batterySeen.get(current) ?? 0) + 1);
    const ok = JSON.stringify(got) === JSON.stringify(want);
    if (!ok) {
      failed += 1;
      console.error(`  ✗ ${label}\n      got:  ${JSON.stringify(got)}\n      want: ${JSON.stringify(want)}`);
    }
  };
  const B = Object.keys(SELF_TEST_BATTERIES);

  // ── 1. append ──────────────────────────────────────────────────────────────
  battery(B[0]);
  {
    const a = appendRow(SWEEP_BODY, '- [ ] #7 (p3) x');
    t('the row goes after the last list item, before the blank tail', a.body.split('\n').slice(4, 8), ['## Rows (3)', '- [ ] #101 (p3) docs: a first row', '- [ ] #102 (p2) a second row', '- [ ] #7 (p3) x']);
    t('the count moved by one because it agreed with the rows', a.countMoved, true);
    const off = appendRow(SWEEP_BODY.replace('(2)', '(9)'), '- [ ] #7 (p3) x');
    t('a count that already disagreed is left as found', [off.countMoved, off.body.includes('## Rows (9)')], [false, true]);
    t('every pre-existing line is still there', linesMissing(SWEEP_BODY, a.body, ['## Rows (2)']), []);
    const tail = appendRow(`${SWEEP_BODY}\n## After\nkept\n`, '- [ ] #7 (p3) x');
    t('a section that a later heading closes takes the row inside it', tail.body.split('\n').indexOf('- [ ] #7 (p3) x') < tail.body.split('\n').indexOf('## After'), true);
    const board = fakeBoard();
    const r = await act(board);
    t('a clean fold exits 0', r.exitCode, 0);
    t('ONE stroke: row, comment, strip, close — in that order', r.calls.map((p) => p.actions.map((a) => a.op)), [['issue_patch', 'comment', 'labels_remove', 'issue_patch']]);
    t('the board after: the row, the card closed duplicate, pm:queue gone, the fold comment signed and stamped', [
      liveRow(board.cards.get(50).body, 7)?.line,
      `${board.cards.get(7).state}/${board.cards.get(7).state_reason}`,
      namesOf(board.cards.get(7).labels).includes('pm:queue'),
      board.comments.get(7).at(-1).body.startsWith(`${SIG}\n\n${FOLD_OPENER} · 2026-12-08T10:00Z · this card is now a row of #50`),
    ], ['- [ ] #7 (p3) datasource: a stale door comment', 'closed/duplicate', false, true]);
    const own = await act(fakeBoard(), ['--row=a row of my own words']);
    t('--row writes its own text after the grade', own.lines.some((l) => l.includes('row: - [ ] #7 (p3) a row of my own words')), true);
  }

  // ── 2. barred classes ──────────────────────────────────────────────────────
  battery(B[1]);
  {
    const fleetEvents = (labels) => namesOf(labels).filter((n) => n.startsWith(GRADE_LABEL_PREFIX)).map((name) => ({ event: 'labeled', label: { name }, actor: { login: 'objectstack-fleet[bot]', type: 'Bot' }, performed_via_github_app: { slug: 'objectstack-fleet' }, created_at: '2026-12-01T00:00:00Z' }));
    const ctx = (extra = {}) => ({ comments: [{ body: 'Triage: lands · size S', created_at: '2026-12-01T00:00:00Z' }], events: fakeBoard().events.get(7), refs: { open: [], mailbox: [] }, ...extra });
    const base = fakeBoard().cards.get(7);
    const classes = (patch, extra) => barredClasses({ ...base, ...patch }, ctx({ events: fleetEvents(patch.labels ?? base.labels), ...extra })).map((b) => b.cls);
    t('the clean card hits no class', classes({}), []);
    t('a review follow-ups card is a bundle', classes({ title: 'review follow-ups of PR #123' }), ['multi-item-bundle']);
    t('two open task items are a bundle', classes({ body: `${SIG}\n- [ ] one\n- [ ] two\n` }), ['multi-item-bundle']);
    t('an ADR title is rule text', classes({ title: 'ADR-0087: amend the window' }), ['adr-or-rule-text']);
    t('a governed path in the body is rule text', classes({ body: `${SIG}\nEdit .claude/skills/pm-dispatch/SKILL.md line 3.` }), ['adr-or-rule-text']);
    t('a dependency bump', classes({ title: 'chore(deps): bump zod to 4.1' }), ['dependency-upgrade']);
    t('a Blocked-by: line, its colon ASCII or full-width (U+FF1A, the shared check-half-states key), its key in any case, read with its targets', [classes({ body: `${SIG}\nBlocked-by: #9\n` }), classes({ body: `${SIG}\n- **blocked-by:** #9\n` }), barredClasses({ ...base, body: `${SIG}\nBlocked-by\uFF1A#9, objectstack-ai/objectui#12\n` }, ctx({ events: fleetEvents(base.labels) })).map((b) => b.why)], [['blocked-behind-pr'], ['blocked-behind-pr'], ['blocked behind other work (a `Blocked-by:` line #9 objectstack-ai/objectui#12)']]);
    t('the key-case fold is line-anchored: a line-start key folds, a mid-line or mid-word blocked-by is left as written', [foldBlockedByKey('- **blocked-by:** #9'), foldBlockedByKey('see the blocked-by: #9 note'), foldBlockedByKey('unblocked-by: #9'), foldBlockedByKey('x\nblocked-by: #9 and blocked-by too')], ['- **Blocked-by:** #9', 'see the blocked-by: #9 note', 'unblocked-by: #9', 'x\nBlocked-by: #9 and blocked-by too']);
    t('p1', classes({ labels: [{ name: 'priority:p1' }] }), ['p1']);
    t('ungraded', classes({ labels: [] }), ['ungraded']);
    t('wrong data', classes({ title: 'export writes wrong data for a null date' }), ['wrong-data']);
    t('security', classes({ labels: [{ name: 'priority:p3' }, { name: 'security' }] }), ['security']);
    t('an audit sizing it M', classes({}, { comments: [{ body: 'Triage: lands · size M', created_at: '2026-12-01T00:00:00Z' }] }), ['size-m-plus']);
    t('no audit size and none declared', classes({}, { comments: [] }), ['size-m-plus']);
    t('no audit size, --size=S declared: admitted', barredClasses(base, ctx({ comments: [], declaredSize: 'S' })).map((b) => b.cls), []);
    t('a topic child', classes({ body: `${SIG}\nSource: topic #400\n` }), ['topic-child']);
    t('an assignee', classes({ assignees: [{ login: 'os-elon' }] }), ['claimed']);
    t('a Claim: comment', classes({}, { comments: [{ body: 'Triage: x · size S', created_at: '2026-12-01T00:00:00Z' }, { body: 'Claim: mine\nBranch: `claude/issue-7-x`', created_at: '2026-12-02T00:00:00Z' }] }), ['claimed']);
    t('an open PR referencing it, and an unread timeline', [classes({}, { refs: { open: [12], mailbox: [] } }), classes({}, { refs: null })], [['claimed'], ['claimed']]);
    t('Source: maintainer', classes({ body: `${SIG}\nSource: maintainer, verbatim.\n` }), ['maintainer-filed-or-graded']);
    t('a hand-set grade (a person labelled it)', classes({}, { events: [{ event: 'labeled', label: { name: 'priority:p3' }, actor: { login: 'hotlong', type: 'User' }, created_at: '2026-12-01T00:00:00Z' }] }), ['maintainer-filed-or-graded']);
    t('needs-user-decision and pm:epic', classes({ labels: [{ name: 'priority:p3' }, { name: 'needs-user-decision' }, { name: 'pm:epic' }] }), ['decision', 'epic']);
    const board = fakeBoard({ cards: { 7: { labels: [{ name: 'priority:p1' }, { name: 'security' }] } } });
    const r = await act(board);
    t('the act refuses with every class listed and sends nothing', [r.exitCode, r.calls.length, r.lines.filter((l) => l.startsWith('  - [')).length], [2, 0, 3]);
  }

  // ── 3. the target ──────────────────────────────────────────────────────────
  battery(B[2]);
  {
    t('another repository is refused before any read', planFrom(parseArgs(['--source=7', '--target=objectstack-ai/cloud#5586', `--signature=${SIG}`]), {}).errors.some((e) => e.includes('another repository')), true);
    const r1 = await act(fakeBoard({ cards: { 50: { title: 'Some card' } } }));
    t('a target not titled Sweep', [r1.exitCode, r1.calls.length, r1.text.includes('does not open with `Sweep`')], [2, 0, true]);
    const r2 = await act(fakeBoard({ cards: { 50: { state: 'closed' } } }));
    t('a closed target', [r2.exitCode, r2.text.includes('it is closed')], [2, true]);
    const r3 = await act(fakeBoard({ cards: { 50: { body: `${SIG}\nno rows here\n` } } }));
    t('a target with no Rows heading', [r3.exitCode, r3.text.includes('no `## Rows` heading')], [2, true]);
    const r4 = await act(fakeBoard({ cards: { 50: { body: SWEEP_BODY.replace(/^triage@[^\n]*\n/, 'An unsigned opener\n') } } }));
    t('a target whose body opens with no signature is refused by the relay door rule', [r4.exitCode, r4.calls.length, r4.text.includes('opens with no signature')], [2, 0, true]);
    t('the same card twice', planFrom(parseArgs(['--source=7', '--target=7', `--signature=${SIG}`]), {}).ok, false);
  }

  // ── 4. idempotence ─────────────────────────────────────────────────────────
  battery(B[3]);
  {
    const board = fakeBoard();
    await act(board);
    const again = await act(board);
    t('a second run on a folded card sends nothing and says so', [again.exitCode, again.calls.length, again.text.includes('already folded')], [0, 0, true]);
    t('…and the body still carries ONE row for the card', rowsFor(board.cards.get(50).body, 7).length, 1);
    const half = fakeBoard();
    await act(half, [], { relay: fakeRelay(half, { drop: 'issue_patch' }) });
    half.cards.get(50).body = appendRow(SWEEP_BODY, '- [ ] #7 (p3) datasource: a stale door comment').body;
    const resumed = await act(half);
    t('a half-done fold (row, comment and strip landed, close lost) sends only the close', [resumed.exitCode, resumed.calls.map((p) => p.actions.map((a) => a.op))], [0, [['issue_patch']]]);
    const elsewhere = await act(fakeBoard({ cards: { 7: { state: 'closed', state_reason: 'duplicate' } } }));
    t('a card closed duplicate with no row here was folded elsewhere: refused', [elsewhere.exitCode, elsewhere.text.includes('folded elsewhere')], [2, true]);
    const otherClose = await act(fakeBoard({ cards: { 7: { state: 'closed', state_reason: 'completed' } } }));
    t('a card closed for another reason does not fold', otherClose.exitCode, 2);
  }

  // ── 5. the stale-body re-read ──────────────────────────────────────────────
  battery(B[4]);
  {
    const board = fakeBoard();
    board.onGet = (n, count, b) => {
      if (n === 50 && count === 2) b.cards.get(50).body = b.cards.get(50).body.replace('- [ ] #101', '- [x] #101');
    };
    const r = await act(board);
    const sent = r.calls[0]?.actions[0]?.body ?? '';
    t('the body sent carries the tick written after the plan read', sent.includes('- [x] #101 (p3) docs: a first row'), true);
    t('…and the new row', liveRow(sent, 7) !== null, true);
    t('…and the act says the body moved and reads it back stored', [r.exitCode, r.text.includes('changed since the plan read')], [0, true]);
  }

  // ── 6. --return ────────────────────────────────────────────────────────────
  battery(B[5]);
  {
    const s = strikeRow(appendRow(SWEEP_BODY, '- [ ] #7 (p3) x').body, 7, 'needs a migration');
    t('strike changes exactly that one line', [s.to, linesMissing(SWEEP_BODY.replace('(2)', '(3)'), s.body)], ['- ~~#7 (p3) x~~ · returned: needs a migration', []]);
    t('a ticked row is refused', strikeRow(SWEEP_BODY.replace('- [ ] #101', '- [x] #101'), 101, 'r').ok, false);
    const board = fakeBoard();
    await act(board);
    const back = await act(board, ['--return', '--reason=it needs a schema change']);
    t('return: strike, reopen, comment — ONE stroke, read back', [back.exitCode, back.calls.at(-1).actions.map((a) => a.op), board.cards.get(7).state, liveRow(board.cards.get(50).body, 7)], [0, ['issue_patch', 'issue_patch', 'comment'], 'open', null]);
    t('…the return comment is signed and names the target', board.comments.get(7).at(-1).body.startsWith(`${SIG}\n\n${RETURN_OPENER} · 2026-12-08T10:00Z · this card's row on #50 is struck`), true);
    const twice = await act(board, ['--return', '--reason=again']);
    t('a returned card changes nothing on a second --return', [twice.exitCode, twice.calls.length, twice.text.includes('already returned')], [0, 0, true]);
    const none = await act(fakeBoard(), ['--return', '--reason=r']);
    t('--return with no row is refused', none.exitCode, 2);
    const shipped = fakeBoard();
    shipped.cards.get(50).body = appendRow(SWEEP_BODY, '- [x] #7 (p3) shipped').body;
    t('--return on a shipped (ticked) row is refused', (await act(shipped, ['--return', '--reason=r'])).exitCode, 2);
    board.clock += 60_000;
    const refold = await act(board);
    t('a re-fold after a return appends a fresh row beside the struck one', [refold.exitCode, rowsFor(board.cards.get(50).body, 7).map((r) => r.struck)], [0, [true, false]]);
  }

  // ── 7. the relay only ──────────────────────────────────────────────────────
  battery(B[6]);
  {
    const direct = await act(fakeBoard(), [], { route: { transport: 'direct', session: null, reason: 'not a cloud container' } });
    t('a direct route is PREREQUISITE NOT MET, nothing sent', [direct.exitCode, direct.calls.length], [3, 0]);
    const other = await act(fakeBoard(), [], { route: { ...ROUTE, session: 'session_01BBBBBBBBBBBBBBBBBBBBBB' } });
    t('a signature for another session than the envelope is refused', [other.exitCode, other.calls.length], [2, 0]);
    for (const [state, code] of [['refused', 5], ['failure', 5], ['no-run', 6]]) {
      const b = fakeBoard();
      const r = await act(b, [], { relay: fakeRelay(b, { state }) });
      t(`relay ${state} → exit ${code}, ONE dispatch, never re-sent`, [r.exitCode, r.calls.length], [code, 1]);
    }
    const lie = fakeBoard();
    const r = await act(lie, [], { relay: fakeRelay(lie, { drop: 'labels_remove' }) });
    t('a successful run whose board disagrees is exit 4, naming what', [r.exitCode, r.text.includes('still carries pm:queue')], [4, true]);
    const unread = fakeBoard();
    unread.unread.add('7/timeline');
    t('an unread timeline refuses as claimed-unknown (fail closed)', (await act(unread)).exitCode, 2);
    const noRun = fakeRelay(fakeBoard(), { state: 'no-run' });
    const probe = await relayMissProbe({ route: ROUTE, send: noRun.send });
    t('the conformance probe answers what the tool does: exit 6 after ONE dispatch, reads only, the UNCONFIRMED sentence', [probe.exit, noRun.calls.length, probe.calls.length > 0 && probe.calls.every((c) => c.startsWith('GET ')), probe.text.includes('UNCONFIRMED')], [6, 1, true, true]);
    const ctl = fakeRelay(fakeBoard());
    const control = await relayMissProbe({ route: { transport: 'direct', session: null, reason: 'conformance: direct' }, send: ctl.send });
    t('…its relay-only control: a direct route reads the two cards, then refuses exit 3 with no dispatch', [control.exit, ctl.calls.length, control.calls], [3, 0, [`GET /repos/${REPO}/issues/7`, `GET /repos/${REPO}/issues/50`]]);
    t('the relay-only declaration the conformance reads is set', relayOnly, true);
  }

  // ── 8. usage ───────────────────────────────────────────────────────────────
  battery(B[7]);
  {
    const p = (argv) => planFrom(parseArgs(argv), {});
    t('no source', p(['--target=50', `--signature=${SIG}`]).ok, false);
    t('no signature', p(['--source=7', '--target=50']).ok, false);
    t('a malformed signature', p(['--source=7', '--target=50', '--signature=me']).ok, false);
    t('--return without --reason', p(['--return', '--source=7', '--target=50', `--signature=${SIG}`]).ok, false);
    t('a row with a backtick', p(['--source=7', '--target=50', `--signature=${SIG}`, '--row=a `x`']).ok, false);
    t('--size L is not a fold size, and --size reaches the judge', [p(['--source=7', '--target=50', `--signature=${SIG}`, '--size=XS']).size, barredClasses(fakeBoard().cards.get(7), { comments: [], events: fakeBoard().events.get(7), refs: { open: [] }, declaredSize: 'L' }).map((b) => b.cls)], ['XS', ['size-m-plus']]);
    t('an unknown flag is kept for the refusal', parseArgs(['--frobnicate']).unknown, ['--frobnicate']);
  }

  // ── the floor ──────────────────────────────────────────────────────────────
  const floorFailure = (message) => {
    console.error(`✗ self-test floor: ${message}`);
    failed += 1;
  };
  if (B.length < SELF_TEST_BATTERY_FLOOR) floorFailure(`SELF_TEST_BATTERIES declares ${B.length} batteries, below the pinned ${SELF_TEST_BATTERY_FLOOR}.`);
  for (const [name, count] of batterySeen) if (!B.includes(name)) floorFailure(`battery "${name}" registered ${count} case(s) and is not declared.`);
  for (const name of B) {
    const count = batterySeen.get(name) ?? 0;
    if (count < SELF_TEST_BATTERIES[name]) floorFailure(count === 0 ? `battery "${name}" DID NOT RUN.` : `battery "${name}" registered ${count} case(s), below its floor of ${SELF_TEST_BATTERIES[name]}.`);
  }
  if (failed > 0) {
    console.error(`\n✗ fold-card self-test: ${failed} failure(s) (cases and floor).`);
    return 1;
  }
  const total = [...batterySeen.values()].reduce((a, b) => a + b, 0);
  console.log(`✓ fold-card self-test: ${total} cases pass across ${B.length} batteries — append, every barred class refused, the target judged, idempotence, the stale-body re-read, --return, the relay only, usage.`);
  selfTestReachedVerdict = true;
  return 0;
}

// ---------------------------------------------------------------------------
// Dispatch
// ---------------------------------------------------------------------------

const USAGE = [
  'usage:',
  "  node scripts/pm/fold-card.mjs --source=N --target=N --signature='LANE@ACCOUNT · ACCOUNT · SESSION' [--row=TEXT] [--size=XS|S] [--repo=owner/name] [--dry-run] [--json]",
  "  node scripts/pm/fold-card.mjs --return --source=N --target=N --signature='…' --reason=TEXT [--repo=owner/name] [--dry-run] [--json]",
  '  node scripts/pm/fold-card.mjs --self-test',
  '',
  '  Writes through the fleet-write relay only (OS_FLEET_TRANSPORT=dispatch, OS_FLEET_SESSION=this seat\'s session).',
  `  Exits: 0 done or nothing owed · ${EXIT_USAGE} usage or refused · ${EXIT_PREREQUISITE} prerequisite · ${EXIT_BOARD_DISAGREES} board disagrees · ${EXIT_PLATFORM_REFUSAL} relay refused / run failed · ${EXIT_UNCONFIRMED} UNCONFIRMED`,
].join('\n');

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
  console.error(`⚠️  could not re-exec with ${plan.flag} (${child.error?.message ?? 'no exit status'}); continuing in-process.`);
  return null;
}

export async function main(argv) {
  const o = parseArgs(argv);
  if (o.help) {
    console.log(USAGE);
    return EXIT_OK;
  }
  if (o.selfTest) return selfTest();
  if (o.unknown.length) {
    console.error(`${TOOL}: unrecognised argument ${o.unknown.map((u) => `\`${u}\``).join(', ')}\n\n${USAGE}`);
    return EXIT_USAGE;
  }
  const plan = planFrom(o, process.env);
  if (!plan.ok) {
    for (const e of plan.errors) console.error(`✗ ${TOOL}: ${e}`);
    console.error('  Nothing was sent.');
    return EXIT_USAGE;
  }
  const rearmed = rearmThroughProxy(argv);
  if (rearmed !== null) return rearmed;
  const result = await runFold(plan);
  for (const line of result.lines) console.error(line);
  if (o.json) console.log(JSON.stringify({ exit: result.exitCode, ...(result.summary ?? {}), owed: result.owed ?? [], barred: result.barred ?? [] }));
  return result.exitCode;
}

if (isEntrypoint(import.meta.url)) {
  const code = await main(process.argv.slice(2));
  if (process.argv.includes('--self-test') && !selfTestReachedVerdict) {
    console.error('\n✗ fold-card self-test: selfTest() returned without reaching its verdict, so no success line was printed. Exiting 0 here would report a self-test that never finished as one that passed.\n');
    process.exit(1);
  }
  process.exit(code);
}
