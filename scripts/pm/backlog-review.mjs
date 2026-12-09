#!/usr/bin/env node
// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * backlog-review — the weekly lean backlog review's input: stale p3 and idle p2 cards in both repositories, each
 * with the evidence triage reads to propose `close`, `fold` or `raise`. Read-only.
 *
 *   node scripts/pm/backlog-review.mjs                                   # both repositories, text
 *   node scripts/pm/backlog-review.mjs --json                            # the same reading as one JSON document
 *   node scripts/pm/backlog-review.mjs --repo objectstack-ai/objectstack # one repository (repeatable)
 *   node scripts/pm/backlog-review.mjs --fixture board.json              # offline, no network
 *   node scripts/pm/backlog-review.mjs --self-test                       # offline, no network at all
 *
 * ## Why this file exists
 *
 * The maintainer ruled a weekly review of at most 30 proposals, in groups of ten (R5), and that triage closes every
 * class but cost-against-benefit on its own authority (R1), fleet leaf cards on a paused line included (R3) — ruling
 * record 7509993518, all answered 「同意」. A review that is asked for once a quarter is a review nobody can keep up
 * with, and the slow half of one is the reading: how old a card is, whether anybody but triage has touched it, whether
 * its epic or its restart condition was closed `not_planned`, whether its fix already merged, whether the files it
 * names still exist. This file is that reading. ⛔ It writes nothing, and it does not pick the 30: triage does, from
 * this list (`references/triage-duties.md`), and every close still goes through `close-cards.mjs`, which re-reads the
 * card live and judges the kept classes again.
 *
 * ## The population — per repository, both by default
 *
 *   - every open issue carrying `priority:p3`;
 *   - every open issue carrying `priority:p2` that nobody but triage has touched for `IDLE_P2_DAYS` days: its newest
 *     comment not signed by a `triage` seat (or, with none, its creation) is at least that old. A p2 touched since is
 *     counted as out of the population, never silently dropped.
 *
 * A card carrying both grades is read once, at its higher grade (`gradeRung`); one that also carries p0 or p1 is
 * excluded with that reason.
 *
 * ## The exclusions — close-cards' own, imported, printed by count and reason
 *
 * A card is left out when any of these holds, judged in this order (`EXCLUSION_REASONS`'s), and the FIRST one met is
 * the reason it is counted under:
 *
 *   1. it carries an assignee, `pm:dispatched`, `pm:retriage` (a summons is outstanding), `needs-user-decision` (the
 *      maintainer's) or a parent label (`pm:epic`, `tracking`: a parent of work, not a leaf);
 *   2. the newest `Claim:` on its thread is not followed by a `Release:` (`card-pick.mjs`'s `ownershipOf`);
 *   3. it is in a KEPT CLASS — `close-cards.mjs`'s `KEPT_CLASSES`, judged by its `keepReasons` with the two extra
 *      reads its `readKeepSignals` owes (the label events behind a grade, the sub-issue parent). ⛔ Never re-spelled
 *      here: a class close-cards adds is a class this review excludes, under its own name, on the next run. The body
 *      and thread are judged before the two reads are bought, so a card in two kept classes counts under the first
 *      class the reads made so far show;
 *   4. an open pull request references it (close-cards' `prReferences`, `pm:mailbox` PRs not counted);
 *   5. it was REOPENED after a lean close: a `reopened` event on its timeline at or after any `Closed-as:` comment,
 *      read against the newest one before it (or, with none, while it carries `lean-close`). R1's safeguard is that
 *      the maintainer can reopen; a reopen is his override, so the same evidence never lists the card again, and a
 *      later close does not erase it. The resume reopen of a `paused-line` close is triage's own, not his: its line is
 *      off the paused list (the list alone decides, whoever reopened it).
 *
 * ## The signals — one row per candidate
 *
 *   - age (days since it was opened) and idle days (since the newest comment not signed by a `triage` seat);
 *   - its sub-issue parent closed `not_planned`; each target its newest `Restart-when:` line names, with its state;
 *   - merged pull requests in its repository whose body binds it with a closing keyword or `Part of`;
 *   - the repository paths its body names and which are absent on `main` (a path present in the other repository
 *     read, or one whose file name is elsewhere on the tree — a move, not a vanished premise — is reported as such,
 *     never as absent);
 *   - its newest `If-never-done:` value, or its absence; its `Source:` and `Filing gate:`;
 *   - the paused or retired line it is on, read from the triage seat post's `Paused lines` block (below).
 *
 * A candidate whose signal is machine evidence carries the close class it points at, one of close-cards'
 * `LEAN_CLOSE_CLASSES` (the self-test checks the import), and the ground it rests on: `delivered` (a merged PR binds it
 * with a closing keyword), `premise-gone` (its parent or a `Restart-when:` target closed `not_planned`, or every path
 * its body names is absent) and `paused-line` (a FLEET-sourced card on a paused line, R3: a seat signature opens its
 * body or the fleet bot filed it, and its `Source:` is not `maintainer` or `topic`). Those cards are listed first.
 * ⚠ Evidence is what triage closes ON, after reading it. The path ground is a string match against the tree, so every
 * row resting on it says so; and a body that names a path as one to add or create (`CREATE_WORDS` near it) voids the
 * path ground — that file is absent because the work is not done, not because the premise is gone.
 *
 * ## The `Paused lines` block — triage's write on its seat post; this file only reads it
 *
 * Read from the body of every open `pm:seat` post in `SEAT_POST_REPO` whose title is a live triage seat
 * (`[PM seat] triage…` with 🟢). The block is a heading line naming `Paused lines`, then one list item per line,
 * fields separated by ` · `, until the next heading:
 *
 *   ## Paused lines
 *   - NAME · 「the maintainer's words」 WHERE · labels: `LABEL`, `LABEL` · epic: REPO#N · paused
 *
 * The first field is the name and the last is `paused` or `retired`; `labels:` and `epic:` (either or both) say which
 * cards are on the line: a card carrying a listed label, or whose sub-issue parent is a listed epic (`REPO#N`: a bare
 * `#N` is the seat post's repository, a short `cloud#N` is that repository under the same owner). An item with no
 * status word, or with neither field, makes the run INCOMPLETE and is named — a line that matches nothing is a signal
 * that reads "not paused" for every card on it. No block on any live triage post is said once, loudly, and is not a
 * gap: the block is written when a line pauses.
 *
 * ## The reads — REST through `gh api`, every page, and the count check
 *
 * Every listing is walked by page number (`gh-pages.mjs`), pull requests dropped, and compared with the platform's
 * own `GET /search/issues` total for the same query: a gap, an unreadable total or `incomplete_results` makes the run
 * INCOMPLETE, ⛔ never a clean list (`references/triage-duties.md`: every enumeration is compared with the platform's
 * count). So does any read a card's judgement needed and did not get: that card is UNJUDGED, named, and neither
 * excluded nor proposed. The accounting is checked too: listed = out of population + excluded + unjudged + candidates.
 * The reads cost a thread, a timeline, the label events and the parent per card that gets that far — a full run is
 * minutes of `gh api`, which is why it runs in a child session.
 *
 * ## Exit codes — capture them BEFORE any pipe
 *
 *   0  COMPLETE: every listing reconciled with the platform's count and every card was judged
 *   1  `--self-test` failed
 *   2  usage
 *   3  PREREQUISITE NOT MET: no repository's listing could be read; nothing was judged
 *   4  INCOMPLETE: a gap, named; whatever was read is printed, ⛔ never as a clean answer
 *
 * ## Self-test
 *
 * `--self-test` drives the population, the exclusions, the signals, the paused-line block, the count check and the
 * CLI against fixtures, with the floor and the handshake AGENTS.md § "Writing a `--self-test`" requires (copied,
 * never imported).
 */

import { readFileSync } from 'node:fs';

import { isEntrypoint } from '../invoked-as.mjs';
import { ownershipOf } from './card-pick.mjs';
import { FLEET_BOT_LOGIN } from './check-handover.mjs';
import {
  DECISION_INBOX_LABEL,
  DEFAULT_SWEEP_REPO,
  closingKeywordTargets,
  gradeRung,
  labelNames,
  partOfTargets,
  readSignatureLine,
} from './check-half-states.mjs';
import { KEPT_CLASSES, LEAN_CLOSE_CLASSES, LEAN_CLOSE_LABEL, keepReasons, prReferences, readClosedAs, readKeepSignals, readTimeline } from './close-cards.mjs';
import { ghApi, readAllPages } from './gh-pages.mjs';

export const EXIT_OK = 0;
export const EXIT_SELF_TEST_FAILED = 1;
export const EXIT_USAGE = 2;
export const EXIT_PREREQUISITE = 3;
export const EXIT_INCOMPLETE = 4;

export const DEFAULT_REPOS = Object.freeze(['objectstack-ai/objectstack', 'objectstack-ai/cloud']);
/** Where the seat posts live. */
export const SEAT_POST_REPO = DEFAULT_SWEEP_REPO;
export const SEAT_LABEL = 'pm:seat';
export const P3_LABEL = 'priority:p3';
export const P2_LABEL = 'priority:p2';
/** A p2 nobody but triage has touched for this many days joins the population (the card's own number). */
export const IDLE_P2_DAYS = 21;
export const TRIAGE_LANE = 'triage';
export const PARENT_LABELS = Object.freeze(['pm:epic', 'tracking']);
export const PAUSED_STATUSES = Object.freeze(['paused', 'retired']);

/** The close classes a machine signal points at — each must be one of close-cards' fixed list (the self-test pins it). */
export const EVIDENCE_CLASSES = Object.freeze({ delivered: 'delivered', premiseGone: 'premise-gone', pausedLine: 'paused-line' });
/** The evidence classes close-cards' `LEAN_CLOSE_CLASSES` no longer carries — empty, or the import moved under this file. Pure. */
export const evidenceClassesOffList = () => Object.values(EVIDENCE_CLASSES).filter((cls) => !LEAN_CLOSE_CLASSES.includes(cls));

/** Words that mark a named path as one the card asks to add or create (header: the signals). */
export const CREATE_WORDS = /\b(?:new|add(?:s|ed|ing)?|creat(?:e|es|ed|ing)|introduc(?:e|es|ed|ing))\b|新建|新增|加/iu;
const CHANGE_LINE = /^\s*(?:[-*+>]\s+|#{1,6}\s+)?[*_]*(?:(?:what to change|proposed (?:fix|change)|the fix|fix)\b|改法|改动)/iu;
export const PATH_CAUTION = 'a string match on the paths the body names: open each, and read the card, before closing';
export const REOPENED_REASON = "reopened after a lean close (the maintainer's override, R1)";

/** The exclusion reasons, in the order they are judged and printed. The kept classes come from close-cards. */
export const EXCLUSION_REASONS = Object.freeze([
  'graded above p2 as well',
  'assigned',
  'pm:dispatched',
  'pm:retriage (a summons is outstanding)',
  `${DECISION_INBOX_LABEL} (the maintainer's)`,
  'a parent card (pm:epic / tracking)',
  'claimed (a Claim: not followed by a Release:)',
  ...KEPT_CLASSES.map((cls) => `kept: ${cls}`),
  'an open PR references it',
  REOPENED_REASON,
]);

const DAY_MS = 86_400_000;
const daysBetween = (fromMs, toMs) => Math.max(0, Math.floor((toMs - fromMs) / DAY_MS));

// ---------------------------------------------------------------------------
// The pure core
// ---------------------------------------------------------------------------

/** A keyed line (`Restart-when:`, `If-never-done:`), past a list marker or emphasis: its value, or null. Pure. */
export function keyedLineValue(line, key) {
  const m = new RegExp(`^\\s*(?:[-*+>]\\s+)?[*_\`]*${key}:[*_\`]*\\s*(.*)$`, 'u').exec(String(line ?? ''));
  return m ? m[1].trim() : null;
}

/** The newest value of a keyed line across the body (oldest) and the comments (in thread order), or null. Pure. */
export function newestKeyed(body, comments, key) {
  let found = null;
  for (const text of [body, ...(comments ?? []).map((c) => c?.body)]) {
    for (const line of String(text ?? '').split(/\r?\n/u)) {
      const v = keyedLineValue(line, key);
      if (v !== null && v !== '') found = v;
    }
  }
  return found;
}

/**
 * Card references in a text, as `owner/name#N` keys: `owner/name#N` as written, a short `name#N` under `defaultRepo`'s
 * owner, a bare `#N` in `defaultRepo`. Pure.
 */
export function cardRefs(text, defaultRepo) {
  const owner = String(defaultRepo).split('/')[0];
  const out = [];
  for (const m of String(text ?? '').matchAll(/(?<![\w/#.-])(?:([A-Za-z0-9_.-]+)\/([A-Za-z0-9_.-]+)|([A-Za-z0-9_.-]+))?#(\d+)\b/gu)) {
    const repo = m[1] ? `${m[1]}/${m[2]}` : m[3] ? `${owner}/${m[3]}` : defaultRepo;
    const key = `${repo}#${m[4]}`;
    if (!out.includes(key)) out.push(key);
  }
  return out;
}

/** `owner/name` of an issue row, from its `repository_url`, else `fallback`. Pure. */
export function repoOfRow(row, fallback) {
  const m = /\/repos\/([^/]+\/[^/]+)$/u.exec(String(row?.repository_url ?? ''));
  return m ? m[1] : fallback;
}

/** The `Source:` phrase (to its first separator, 40 characters at most) and the `Filing gate:` mark a card body states, each null when absent. Pure. */
export function sourceAndGate(body) {
  const text = String(body ?? '');
  const source = /(?:^|[\s·(])[*_`]*Source:[*_`]*\s*([^·,;.\n]{1,60})/mu.exec(text)?.[1].replace(/[`*_]/gu, '').trim().slice(0, 40) || null;
  const gate = /Filing gate:[*_`]*\s*`?([①②③④])/u.exec(text)?.[1] ?? null;
  return { source, gate };
}

/**
 * The repository paths a body names: slash-joined tokens whose first segment is a top-level entry of the tree they
 * are judged against (so a URL, an API path or prose with a slash is not one), a trailing `:LINE` dropped; a token
 * followed by a glob or template character, or ending in `-`/`_`, is a pattern, not a path. Pure.
 */
export function namedPaths(body, topLevel) {
  const out = [];
  for (const m of String(body ?? '').matchAll(/(?:^|[\s`'"(\[])((?:\.?[A-Za-z0-9_@-][A-Za-z0-9_.@-]*\/)+[A-Za-z0-9_.@-]+)/gu)) {
    const next = String(body ?? '')[m.index + m[0].length] ?? '';
    if (/[*{<$]/u.test(next)) continue;
    const path = m[1].replace(/:\d+(?:[-:]\d+)*$/u, '').replace(/[.,;:]+$/u, '');
    if (/[-_]$/u.test(path) || !topLevel.has(path.split('/')[0]) || out.includes(path)) continue;
    out.push(path);
  }
  return out;
}

/** A tree read: the set of every path on it, its top-level entries, and every path by its last segment. Pure. */
export function treeIndex(tree) {
  const all = new Set();
  const top = new Set();
  const byBase = new Map();
  for (const e of Array.isArray(tree?.tree) ? tree.tree : []) {
    if (typeof e?.path !== 'string') continue;
    all.add(e.path);
    top.add(e.path.split('/')[0]);
    const base = e.path.split('/').at(-1);
    byBase.set(base, [...(byBase.get(base) ?? []), e.path]);
  }
  return { all, top, byBase };
}

/**
 * The paths a body names, judged against the trees read: `absent` (on no tree, and no file of that name on this
 * one), `moved` (absent as written, but a file of that name is on this tree: `{ path, now }`), `elsewhere` (on the
 * other repository's tree). Only `absent` is evidence a premise is gone; a moved file is not. Pure.
 */
export function judgePaths(named, repo, trees) {
  const own = trees.get(repo).index;
  const out = { named, absent: [], moved: [], elsewhere: [], judged: true };
  for (const p of named) {
    if (own.all.has(p)) continue;
    if ([...trees.entries()].some(([r, t]) => r !== repo && t.ok && t.index.all.has(p))) out.elsewhere.push(p);
    else if (own.byBase.has(p.split('/').at(-1))) out.moved.push({ path: p, now: own.byBase.get(p.split('/').at(-1)).slice(0, 3) });
    else out.absent.push(p);
  }
  return out;
}

/**
 * The named paths the body asks to add or create: a `CREATE_WORDS` word within 80 characters before or 40 after the
 * path on its line (the path itself not read), or anywhere on a "What to change"-style line. Pure.
 */
export function createIntentPaths(body, paths) {
  const hits = new Set();
  for (const line of String(body ?? '').split(/\r?\n/u)) {
    for (const p of paths) {
      for (let at = line.indexOf(p); at >= 0; at = line.indexOf(p, at + 1)) {
        const around = `${line.slice(Math.max(0, at - 80), at)} ${line.slice(at + p.length, at + p.length + 40)}`;
        if (CREATE_WORDS.test(around) || (CHANGE_LINE.test(line) && CREATE_WORDS.test(line.split(p).join(' ')))) hits.add(p);
      }
    }
  }
  return paths.filter((p) => hits.has(p));
}

/** Is a card fleet-sourced (R3's fleet leaf card): filed by a fleet seat (signature or the fleet bot), `Source:` not `maintainer`/`topic`? Pure. */
export const isFleetSourced = (card, source) =>
  (readSignatureLine(card?.body) !== null || card?.user?.login === FLEET_BOT_LOGIN) && !/^(?:maintainer|topic)\b/iu.test(source ?? '');

/**
 * The reopen that overrides a lean close (header: exclusion 5): the newest `reopened` timeline event at or after the
 * card's EARLIEST `Closed-as:` comment (or any, when there is none but the card carries `lean-close`) that is not the
 * line-resume reopen triage-duties.md orders (线恢复 ⇒ 重开); `"LOGIN reopened it DATE"` or null. Each reopen is
 * judged against the newest `Closed-as:` comment at or before it, so an override of an earlier close is never
 * forgotten behind a later close. `stillPaused`: the card is on a listed paused line now (`pausedLineOf`). Pure.
 */
export function reopenAfterLeanClose(card, comments, events, stillPaused = false) {
  const closes = (comments ?? [])
    .map((c) => ({ read: readClosedAs(c?.body), at: Date.parse(c?.created_at ?? '') || -Infinity }))
    .filter((c) => c.read.ok)
    .sort((a, b) => a.at - b.at);
  if (closes.length === 0 && !labelNames(card ?? {}).includes(LEAN_CLOSE_LABEL)) return null;
  const since = closes.length ? closes[0].at : -Infinity;
  // A line resume is not an override. Only a reopen of a `paused-line` close can be one (its sole premise is the
  // pause; a close of any other class, or a bare label with no class, reopened by anyone stays his override), and the
  // paused list alone decides it, never the actor: seats write through the fleet bot and a seat on a shared account
  // reopens under a person's login, so either may be carrying out the maintainer's word. The line off the paused list
  // is the resume; the line still listed is the override, whoever reopened it.
  const isResume = (e) => {
    const t = Date.parse(e?.created_at ?? '');
    const under = Number.isFinite(t) ? closes.filter((c) => c.at <= t).at(-1) : closes.at(-1);
    return under?.read.cls === EVIDENCE_CLASSES.pausedLine && !stillPaused;
  };
  const ev = (events ?? []).filter((e) => e?.event === 'reopened' && !(Date.parse(e?.created_at ?? '') < since) && !isResume(e)).at(-1);
  if (!ev) return null;
  return `${ev.actor?.login ?? 'someone'} reopened it ${String(ev.created_at ?? '').slice(0, 10) || '(no date)'}`;
}

/** Was this comment written by a triage seat (its first line is a `triage` lane signature)? Pure. */
export const isTriageComment = (comment) => readSignatureLine(comment?.body)?.lane === TRIAGE_LANE;

/** The time a card was last touched by anybody but triage: its newest such comment, else its creation. Pure. */
export function lastTouchMs(card, comments) {
  let at = Date.parse(card?.created_at ?? '');
  let byComment = false;
  for (const c of comments ?? []) {
    if (isTriageComment(c)) continue;
    const t = Date.parse(c?.created_at ?? '');
    if (Number.isFinite(t) && (!Number.isFinite(at) || t >= at)) {
      at = t;
      byComment = true;
    }
  }
  return { at, byComment };
}

/**
 * The merged pull requests in `repo` whose body binds card `number`: `{ number, relation }`, `relation` `closes` (a
 * closing keyword) or `part of`. Read off the timeline's cross-references; a PR in another repository is not read
 * (its `#N` is that repository's number). Pure.
 */
export function mergedBindingPrs(timeline, repo, number) {
  const target = String(number);
  const found = new Map();
  for (const event of Array.isArray(timeline) ? timeline : []) {
    if (event?.event !== 'cross-referenced') continue;
    const src = event?.source?.issue;
    if (!src?.pull_request?.merged_at || typeof src.number !== 'number') continue;
    if (repoOfRow(src, repo) !== repo) continue;
    const relation = closingKeywordTargets(src.body ?? '').has(target) ? 'closes' : partOfTargets(src.body ?? '').has(target) ? 'part of' : null;
    if (relation && !(found.get(src.number)?.relation === 'closes')) found.set(src.number, { number: src.number, relation });
  }
  return [...found.values()].sort((a, b) => a.number - b.number);
}

/**
 * The `Paused lines` block of one seat post body (header: the block). `{ lines, malformed }`: each line
 * `{ name, status, labels, epics, source, post }`, each malformed item `{ post, item, why }`. Pure.
 */
export function parsePausedBlock(body, { post = null, repo = SEAT_POST_REPO } = {}) {
  const lines = [];
  const malformed = [];
  let inBlock = false;
  for (const raw of String(body ?? '').split(/\r?\n/u)) {
    const heading = /^\s*(?:#{1,6}\s+|\*\*)/u.test(raw);
    if (heading) {
      inBlock = /paused lines/iu.test(raw);
      continue;
    }
    if (!inBlock) continue;
    const item = /^\s*[-*+]\s+(.*)$/u.exec(raw);
    if (!item) continue;
    const fields = item[1].split(' · ').map((f) => f.trim()).filter(Boolean);
    const status = (fields.at(-1) ?? '').replace(/[`*_]/gu, '').trim().toLowerCase();
    const labels = [];
    const epics = [];
    const rest = [];
    for (const f of fields.slice(1, -1)) {
      const lab = /^labels?:\s*(.+)$/iu.exec(f);
      const epic = /^epics?:\s*(.+)$/iu.exec(f);
      if (lab) labels.push(...lab[1].split(/[,\s]+/u).map((l) => l.replace(/[`*_]/gu, '').trim()).filter(Boolean));
      else if (epic) epics.push(...cardRefs(epic[1], repo));
      else rest.push(f);
    }
    const name = (fields[0] ?? '').replace(/[`*_]/gu, '').trim();
    const why = !PAUSED_STATUSES.includes(status)
      ? `its last field is \`${status || '(none)'}\`, not ${PAUSED_STATUSES.map((s) => `\`${s}\``).join(' or ')}`
      : labels.length === 0 && epics.length === 0
        ? 'it names neither `labels:` nor `epic:`, so no card can be found on it'
        : null;
    if (why || !name) malformed.push({ post, item: item[1].slice(0, 160), why: why ?? 'it has no name' });
    else lines.push({ name, status, labels, epics, source: rest.join(' · '), post });
  }
  return { lines, malformed };
}

/** Is a seat post's title a live triage seat? Pure. */
export const isLiveTriagePost = (row) => /^\[PM seat\] triage(?:[@#\s]|$)/u.test(String(row?.title ?? '')) && String(row?.title ?? '').includes('🟢');

/** The paused line a card is on (a listed label, or its parent is a listed epic), or null. Pure. */
export function pausedLineOf(card, parentKey, paused) {
  const labels = labelNames(card ?? {});
  return paused.find((l) => l.labels.some((x) => labels.includes(x)) || (parentKey !== null && l.epics.includes(parentKey))) ?? null;
}

/**
 * The close class the signals point at and the ground it rests on, `{ cls, ground }`, or null: `delivered` over
 * `premise-gone` over `paused-line`, so the comment names the strongest evidence. A path named as one to create voids
 * the path ground; a card not fleet-sourced is never `paused-line` (R3). Pure.
 */
export function judgeEvidence(signals) {
  if (signals.mergedPrs.some((p) => p.relation === 'closes')) return { cls: EVIDENCE_CLASSES.delivered, ground: 'a merged PR closes it' };
  const gone = (ground) => ({ cls: EVIDENCE_CLASSES.premiseGone, ground });
  if (signals.parent?.notPlanned === true) return gone('its parent closed not_planned');
  if (signals.restartWhen?.targets?.some((t) => t.state === 'closed' && t.reason === 'not_planned')) return gone('a Restart-when: target closed not_planned');
  const { named, absent, created = [] } = signals.paths;
  if (named.length > 0 && absent.length === named.length && created.length === 0) return gone(`every named path is absent — ${PATH_CAUTION}`);
  if (signals.pausedLine && signals.fleetSourced === true) return { cls: EVIDENCE_CLASSES.pausedLine, ground: 'a fleet card on a paused line' };
  return null;
}
export const evidenceOf = (signals) => judgeEvidence(signals)?.cls ?? null;

/** The label-only exclusion reason, or null. Pure. */
export function labelExclusion(card) {
  const labels = labelNames(card ?? {});
  const assignees = Array.isArray(card?.assignees) ? card.assignees : card?.assignee ? [card.assignee] : [];
  if (assignees.length > 0) return 'assigned';
  if (labels.includes('pm:dispatched')) return 'pm:dispatched';
  if (labels.includes('pm:retriage')) return 'pm:retriage (a summons is outstanding)';
  if (labels.includes(DECISION_INBOX_LABEL)) return `${DECISION_INBOX_LABEL} (the maintainer's)`;
  if (PARENT_LABELS.some((l) => labels.includes(l))) return 'a parent card (pm:epic / tracking)';
  return null;
}

// ---------------------------------------------------------------------------
// The walk — `get` is injected (`{ ok, value }` / `{ ok: false, error }`, gh-pages' shape)
// ---------------------------------------------------------------------------

const is404 = (r) => !r.ok && /\b404\b|Not Found/iu.test(String(r.error ?? ''));

/** close-cards' readers take `call(path) → { status, json }`; this adapts gh-pages' `get` to it. */
export function callFromGet(get) {
  return async (path) => {
    const r = get(path);
    if (r.ok) return { status: 200, json: r.value };
    const m = /HTTP (\d{3})/u.exec(String(r.error ?? ''));
    return { status: m ? Number(m[1]) : 0, json: null, error: r.error };
  };
}

/** The platform's own count for one query: `{ ok, total }` or `{ ok: false, why }`. */
function platformCount(get, repo, label) {
  const r = get(`/search/issues?q=${encodeURIComponent(`repo:${repo} is:issue is:open label:${label}`)}&per_page=1`);
  if (!r.ok || typeof r.value?.total_count !== 'number') return { ok: false, why: `the platform count of open \`${label}\` in ${repo} could not be read (${r.error ?? 'no total_count'})` };
  if (r.value.incomplete_results === true) return { ok: false, why: `the platform count of open \`${label}\` in ${repo} answered incomplete_results` };
  return { ok: true, total: r.value.total_count };
}

/** Every live triage seat post's `Paused lines` block. `{ ok, lines, malformed, posts }` or `{ ok: false, why }`. */
export function readPausedLines(get) {
  const listed = readAllPages(`/repos/${SEAT_POST_REPO}/issues?state=open&labels=${encodeURIComponent(SEAT_LABEL)}`, { get });
  if (!listed.ok) return { ok: false, why: `the triage seat posts could not be read (${listed.error}), so the paused-line signal is unread` };
  const posts = listed.value.filter((row) => row && !row.pull_request && isLiveTriagePost(row));
  const lines = [];
  const malformed = [];
  for (const post of posts) {
    const block = parsePausedBlock(post.body, { post: post.number });
    for (const l of block.lines) if (!lines.some((x) => x.name.toLowerCase() === l.name.toLowerCase())) lines.push(l);
    malformed.push(...block.malformed);
  }
  return { ok: true, lines, malformed, posts: posts.map((p) => p.number) };
}

/**
 * One repository's reading. `{ repo, prerequisite }` when its listings cannot be read at all; else the counts, the
 * exclusions, the unjudged cards, the candidates and the gaps.
 */
export async function reviewRepo({ repo, nowMs, get, paused, trees }) {
  const gaps = [];
  const reads = { pages: 0, threads: 0, timelines: 0, keepSignals: 0, targets: 0 };
  const counted = (p) => {
    reads.pages += 1;
    return get(p);
  };
  const listings = {};
  for (const label of [P3_LABEL, P2_LABEL]) {
    const listed = readAllPages(`/repos/${repo}/issues?state=open&labels=${encodeURIComponent(label)}`, { get: counted });
    if (!listed.ok) return { repo, prerequisite: `the open \`${label}\` listing of ${repo} could not be read: ${listed.error}` };
    const rows = listed.value.filter((row) => row && !row.pull_request);
    const total = platformCount(get, repo, label);
    if (!total.ok) gaps.push(total.why);
    else if (total.total !== rows.length) gaps.push(`the walk returned ${rows.length} open \`${label}\` issue(s) in ${repo} and the platform counts ${total.total}`);
    listings[label] = { rows, total: total.ok ? total.total : null };
  }
  const byNumber = new Map();
  for (const row of [...listings[P3_LABEL].rows, ...listings[P2_LABEL].rows]) if (!byNumber.has(row.number)) byNumber.set(row.number, row);
  const cards = [...byNumber.values()].sort((a, b) => a.number - b.number);

  const tree = trees.get(repo);
  if (!tree.ok) gaps.push(`the tree of ${repo}'s main could not be read in full (${tree.why}), so its path signal is unread`);
  const call = callFromGet(get);
  const targetCache = new Map();
  const readTarget = (key) => {
    if (targetCache.has(key)) return targetCache.get(key);
    reads.targets += 1;
    const [r, n] = key.split('#');
    const res = get(`/repos/${r}/issues/${n}`);
    const out = res.ok ? { key, state: res.value?.state ?? 'unknown', reason: res.value?.state_reason ?? null } : { key, state: 'unread', reason: null, error: res.error };
    targetCache.set(key, out);
    return out;
  };

  const outOfPopulation = [];
  const excluded = [];
  const unjudged = [];
  const candidates = [];
  for (const card of cards) {
    const ref = `${repo}#${card.number}`;
    const rung = gradeRung(card);
    const exclude = (reason, detail = null) => excluded.push({ card, reason, detail });
    if (rung !== 2 && rung !== 3) {
      exclude('graded above p2 as well');
      continue;
    }
    const byLabel = labelExclusion(card);
    if (byLabel) {
      exclude(byLabel);
      continue;
    }
    reads.threads += 1;
    const thread = readAllPages(`/repos/${repo}/issues/${card.number}/comments`, { get });
    if (!thread.ok) {
      unjudged.push({ card, why: `its thread could not be read (${thread.error})` });
      continue;
    }
    const comments = thread.value;
    const touch = lastTouchMs(card, comments);
    const idleDays = Number.isFinite(touch.at) ? daysBetween(touch.at, nowMs) : null;
    if (rung === 2 && !(idleDays !== null && idleDays >= IDLE_P2_DAYS)) {
      outOfPopulation.push({ card, why: `p2 touched ${idleDays ?? '?'} day(s) ago, under ${IDLE_P2_DAYS}` });
      continue;
    }
    const own = ownershipOf(comments);
    if (own && own.kind === 'claim') {
      exclude('claimed (a Claim: not followed by a Release:)', own.signature?.line ?? 'unsigned');
      continue;
    }
    const cheap = keepReasons({ card, thread: comments, handSet: null, parent: null });
    if (cheap.length > 0) {
      exclude(`kept: ${cheap[0].cls}`, cheap.map((k) => `${k.cls}: ${k.detail}`).join('; '));
      continue;
    }
    reads.timelines += 1;
    const timeline = await readTimeline(call, `/repos/${repo}/issues/${card.number}`);
    if (!timeline.ok) {
      unjudged.push({ card, why: `its timeline could not be read in full (${timeline.reason}${timeline.res?.error ? `: ${timeline.res.error}` : ''})` });
      continue;
    }
    reads.keepSignals += 1;
    const signals = await readKeepSignals(call, `/repos/${repo}/issues/${card.number}`, { card, thread: comments, ref });
    if (!signals.ok) {
      unjudged.push({ card, why: `${signals.what} could not be read, and a keep is never decided on an unread signal` });
      continue;
    }
    const kept = keepReasons({ card, thread: comments, handSet: signals.handSet, parent: signals.parent });
    if (kept.length > 0) {
      exclude(`kept: ${kept[0].cls}`, kept.map((k) => `${k.cls}: ${k.detail}`).join('; '));
      continue;
    }
    const prs = prReferences(timeline.events);
    if (prs.open.length > 0) {
      exclude('an open PR references it', prs.open.map((n) => `#${n}`).join(', '));
      continue;
    }
    const parent = signals.parent;
    const parentKey = parent && Number.isInteger(parent.number) ? `${repoOfRow(parent, repo)}#${parent.number}` : null;
    const line = pausedLineOf(card, parentKey, paused);
    const reopen = reopenAfterLeanClose(card, comments, timeline.events, line !== null);
    if (reopen) {
      exclude(REOPENED_REASON, reopen);
      continue;
    }

    const restartLine = newestKeyed(card.body, comments, 'Restart-when');
    const restartTargets = restartLine ? cardRefs(restartLine, repo).map(readTarget) : [];
    for (const t of restartTargets) if (t.state === 'unread') gaps.push(`${ref}'s Restart-when: target ${t.key} could not be read (${t.error ?? 'no detail'})`);
    const paths = tree.ok ? judgePaths(namedPaths(card.body, tree.index.top), repo, trees) : { named: [], absent: [], moved: [], elsewhere: [], judged: false };
    paths.created = createIntentPaths(card.body, paths.named);
    const sg = sourceAndGate(card.body);
    const row = {
      card,
      ref,
      grade: rung === 3 ? 'p3' : 'p2',
      ageDays: daysBetween(Date.parse(card.created_at ?? ''), nowMs),
      idleDays,
      idleByComment: touch.byComment,
      signals: {
        parent: parentKey ? { key: parentKey, state: parent.state ?? null, reason: parent.state_reason ?? null, notPlanned: parent.state === 'closed' && parent.state_reason === 'not_planned' } : null,
        restartWhen: restartLine ? { line: restartLine.slice(0, 160), targets: restartTargets } : null,
        mergedPrs: mergedBindingPrs(timeline.events, repo, card.number),
        paths,
        ifNeverDone: newestKeyed(card.body, comments, 'If-never-done'),
        ...sg,
        fleetSourced: isFleetSourced(card, sg.source),
        pausedLine: line ? { name: line.name, status: line.status } : null,
      },
    };
    const ev = judgeEvidence(row.signals);
    row.evidence = ev?.cls ?? null;
    row.evidenceGround = ev?.ground ?? null;
    candidates.push(row);
  }
  candidates.sort((a, b) => (a.evidence ? 0 : 1) - (b.evidence ? 0 : 1) || (b.idleDays ?? 0) - (a.idleDays ?? 0) || a.card.number - b.card.number);
  const accounted = outOfPopulation.length + excluded.length + unjudged.length + candidates.length;
  if (accounted !== cards.length) gaps.push(`${repo}: ${cards.length} card(s) listed but ${accounted} accounted for`);
  for (const u of unjudged) gaps.push(`${repo}#${u.card.number} is unjudged: ${u.why}`);
  return {
    repo,
    listed: { p3: listings[P3_LABEL].rows.length, p2: listings[P2_LABEL].rows.length, cards: cards.length },
    platform: { p3: listings[P3_LABEL].total, p2: listings[P2_LABEL].total },
    reads,
    outOfPopulation,
    excluded,
    unjudged,
    candidates,
    gaps,
  };
}

/** The tree of `repo`'s main: `{ ok, index }` or `{ ok: false, why }` (a truncated tree is not a whole one). */
export function readTree(get, repo) {
  const r = get(`/repos/${repo}/git/trees/main?recursive=1`);
  if (!r.ok) return { ok: false, why: r.error };
  if (r.value?.truncated === true) return { ok: false, why: 'the platform truncated it' };
  if (!Array.isArray(r.value?.tree)) return { ok: false, why: 'no tree in the answer' };
  return { ok: true, index: treeIndex(r.value) };
}

/** The whole review: every repository, the paused lines once, the verdict. */
export async function review({ repos = DEFAULT_REPOS, nowMs = Date.now(), get = ghApi } = {}) {
  const gaps = [];
  const pausedRead = readPausedLines(get);
  const paused = pausedRead.ok ? pausedRead.lines : [];
  if (!pausedRead.ok) gaps.push(pausedRead.why);
  else for (const m of pausedRead.malformed) gaps.push(`a Paused lines item on #${m.post} is malformed — ${m.why}: \`${m.item}\``);
  const trees = new Map(repos.map((r) => [r, readTree(get, r)]));
  const results = [];
  for (const repo of repos) {
    const r = await reviewRepo({ repo, nowMs, get, paused, trees });
    if (r.prerequisite) gaps.push(`${repo} was not read: ${r.prerequisite}`);
    else gaps.push(...r.gaps);
    results.push(r);
  }
  const read = results.filter((r) => !r.prerequisite);
  return { repos, nowMs, paused: pausedRead, results, prerequisite: read.length === 0, complete: gaps.length === 0, gaps };
}

// ---------------------------------------------------------------------------
// Rendering
// ---------------------------------------------------------------------------

const title = (card) => String(card?.title ?? '').replace(/\s+/gu, ' ').slice(0, 90);
const areaOf = (card) => labelNames(card ?? {}).filter((l) => l.startsWith('area:')).join(',') || 'no area';

/** The exclusions of one repository, grouped in `EXCLUSION_REASONS` order: `[{ reason, refs }]`, empty groups dropped. Pure. */
export function exclusionGroups(result) {
  return EXCLUSION_REASONS.map((reason) => ({ reason, refs: result.excluded.filter((e) => e.reason === reason).map((e) => `#${e.card.number}`) })).filter((g) => g.refs.length > 0);
}

/** One candidate's signal line. Pure. */
export function signalText(row) {
  const s = row.signals;
  const parts = [];
  parts.push(s.parent ? `parent ${s.parent.key} ${s.parent.state}${s.parent.reason ? `/${s.parent.reason}` : ''}` : 'no parent');
  if (s.restartWhen) parts.push(`Restart-when: ${s.restartWhen.targets.length ? s.restartWhen.targets.map((t) => `${t.key} ${t.state}${t.reason ? `/${t.reason}` : ''}`).join(', ') : `(no card named: ${s.restartWhen.line})`}`);
  parts.push(s.mergedPrs.length ? `merged PR ${s.mergedPrs.map((p) => `#${p.number} (${p.relation})`).join(', ')}` : 'no merged PR binds it');
  if (!s.paths.judged) parts.push('paths unread');
  else if (s.paths.named.length) parts.push(`paths ${s.paths.named.length} named, ${s.paths.absent.length} absent${s.paths.absent.length ? ` (${s.paths.absent.map((p) => `\`${p}\``).join(', ')})` : ''}${s.paths.moved.length ? `, ${s.paths.moved.length} moved (${s.paths.moved.map((m) => `\`${m.path}\` → \`${m.now[0]}\``).join(', ')})` : ''}${s.paths.elsewhere.length ? `, ${s.paths.elsewhere.length} only in the other repository` : ''}${s.paths.created?.length ? `, ${s.paths.created.length} named as to be created (not evidence)` : ''}`);
  else parts.push('no path named');
  parts.push(`If-never-done: ${s.ifNeverDone ?? 'absent'}`);
  parts.push(`Source: ${s.source ?? 'none'} (${s.fleetSourced ? 'fleet' : 'not fleet'}) · gate ${s.gate ?? 'none'}`);
  parts.push(s.pausedLine ? `on paused line ${s.pausedLine.name} (${s.pausedLine.status})` : 'no paused line');
  return parts.join(' · ');
}

export function verdictLine(r) {
  if (r.prerequisite) return 'backlog-review PREREQUISITE NOT MET — no repository could be read. ⛔ Nothing was judged.';
  const n = r.results.reduce((sum, x) => sum + (x.candidates?.length ?? 0), 0);
  if (!r.complete) return `backlog-review INCOMPLETE — ${r.gaps.length} gap(s), named above. ⛔ Not a clean list: ${n} candidate(s) printed from what was read.`;
  return `backlog-review COMPLETE — ${n} candidate(s) over ${r.results.length} repositor${r.results.length === 1 ? 'y' : 'ies'}`;
}

export function renderText(r) {
  const at = new Date(r.nowMs).toISOString().slice(0, 16) + 'Z';
  const L = [`backlog-review — ${r.repos.join(', ')} · ${at} · open p3, and p2 idle ≥ ${IDLE_P2_DAYS}d, unclaimed, no open PR`];
  if (!r.paused.ok) L.push(`Paused lines: UNREAD — ${r.paused.why}`);
  else if (r.paused.lines.length === 0) L.push(`Paused lines: no \`Paused lines\` block on any live triage seat post (${r.paused.posts.map((p) => `#${p}`).join(', ') || 'none found'}) — no card reads as on a paused line.`);
  else {
    L.push(`Paused lines: ${r.paused.lines.length} line(s) from ${r.paused.posts.map((p) => `#${p}`).join(', ')}:`);
    for (const l of r.paused.lines) L.push(`  · ${l.name} (${l.status}) — labels ${l.labels.join(', ') || 'none'} · epics ${l.epics.join(', ') || 'none'}`);
  }
  for (const x of r.results) {
    L.push('', `== ${x.repo}`);
    if (x.prerequisite) {
      L.push(`  NOT READ — ${x.prerequisite}`);
      continue;
    }
    L.push(`read: open p3 ${x.listed.p3} listed / platform ${x.platform.p3 ?? 'unread'} · open p2 ${x.listed.p2} listed / platform ${x.platform.p2 ?? 'unread'} · ${x.reads.pages} listing page(s) · threads ${x.reads.threads} · timelines ${x.reads.timelines} · keep reads ${x.reads.keepSignals} · Restart-when targets ${x.reads.targets}`);
    L.push(`out of the population: ${x.outOfPopulation.length} p2 touched within ${IDLE_P2_DAYS} days`);
    L.push(`excluded: ${x.excluded.length} card(s), by the first reason met:`);
    for (const g of exclusionGroups(x)) L.push(`  ${g.reason} · ${g.refs.length}: ${g.refs.join(', ')}`);
    if (x.unjudged.length) {
      L.push(`unjudged — a read did not answer: ${x.unjudged.length} card(s) (⛔ neither excluded nor proposed):`);
      for (const u of x.unjudged) L.push(`  #${u.card.number} — ${u.why}`);
    }
    const ev = x.candidates.filter((c) => c.evidence);
    L.push(`candidates: ${x.candidates.length} — ${ev.length} with machine evidence (listed first, with the close class it points at)`);
    for (const c of x.candidates) {
      L.push(`  #${c.card.number} · ${c.grade} · ${areaOf(c.card)} · age ${c.ageDays}d · idle ${c.idleDays ?? '?'}d${c.idleByComment ? '' : ' (no comment but triage\'s)'}${c.evidence ? ` · evidence: ${c.evidence} (${c.evidenceGround})` : ''} — ${title(c.card)}`);
      L.push(`      ${signalText(c)}`);
    }
  }
  if (r.gaps.length) {
    L.push('', 'Gaps:');
    for (const g of r.gaps) L.push(`  · ${g}`);
  }
  L.push('', verdictLine(r));
  return L.join('\n');
}

export function renderJson(r) {
  const card = (c) => ({ number: c.card.number, title: c.card.title ?? '', grade: c.grade, area: areaOf(c.card), age_days: c.ageDays, idle_days: c.idleDays, idle_by_comment: c.idleByComment, evidence: c.evidence, evidence_ground: c.evidenceGround, signals: c.signals });
  return {
    repos: r.repos,
    at: new Date(r.nowMs).toISOString(),
    idle_p2_days: IDLE_P2_DAYS,
    complete: r.complete,
    prerequisite_not_met: r.prerequisite,
    gaps: r.gaps,
    paused_lines: r.paused.ok ? { posts: r.paused.posts, lines: r.paused.lines, malformed: r.paused.malformed } : { unread: r.paused.why },
    results: r.results.map((x) =>
      x.prerequisite
        ? { repo: x.repo, not_read: x.prerequisite }
        : {
            repo: x.repo,
            listed: x.listed,
            platform: x.platform,
            reads: x.reads,
            out_of_population: x.outOfPopulation.map((o) => ({ number: o.card.number, why: o.why })),
            excluded: exclusionGroups(x).map((g) => ({ reason: g.reason, count: g.refs.length, cards: g.refs })),
            excluded_detail: x.excluded.map((e) => ({ number: e.card.number, reason: e.reason, detail: e.detail })),
            unjudged: x.unjudged.map((u) => ({ number: u.card.number, why: u.why })),
            candidates: x.candidates.map(card),
          },
    ),
    verdict: verdictLine(r),
  };
}

// ---------------------------------------------------------------------------
// Fixture — an offline board the same `get` answers
// ---------------------------------------------------------------------------

/**
 * A `get` over a fixture: `{ seatPosts: [row], repos: { "o/r": { issues, totals?: {label: n}, comments?, timeline?,
 * events?, parents?, rows?, tree?: [path] | null, truncated? } } }`, each per-card map keyed by number. A path the
 * fixture does not hold answers 404 (a parent's 404 is "no parent"); a `null` entry answers HTTP 502. Pure.
 */
export function fixtureGet(fixture) {
  const page = (rows, query) => {
    const per = Number(query.get('per_page') ?? 100);
    const p = Number(query.get('page') ?? 1);
    return rows.slice((p - 1) * per, p * per);
  };
  const perCard = (map, n, fallback) => (map?.[n] === null ? null : map?.[n] ?? fallback);
  return (path) => {
    const [bare, qs = ''] = path.split('?');
    const query = new URLSearchParams(qs);
    if (bare === '/search/issues') {
      const q = query.get('q') ?? '';
      const repo = /repo:(\S+)/u.exec(q)?.[1];
      const label = /label:(\S+)/u.exec(q)?.[1];
      const fx = fixture.repos?.[repo];
      if (!fx || fx.totals === null) return { ok: false, error: 'HTTP 502' };
      const total = fx.totals?.[label] ?? (fx.issues ?? []).filter((i) => !i.pull_request && labelNames(i).includes(label)).length;
      return { ok: true, value: { total_count: total, incomplete_results: false } };
    }
    let m = /^\/repos\/([^/]+\/[^/]+)\/issues$/u.exec(bare);
    if (m) {
      const label = query.get('labels');
      if (m[1] === SEAT_POST_REPO && label === SEAT_LABEL) return fixture.seatPosts === null ? { ok: false, error: 'HTTP 502' } : { ok: true, value: page(fixture.seatPosts ?? [], query) };
      const fx = fixture.repos?.[m[1]];
      if (!fx || fx.issues === null) return { ok: false, error: 'HTTP 403' };
      return { ok: true, value: page(fx.issues.filter((i) => labelNames(i).includes(label)), query) };
    }
    m = /^\/repos\/([^/]+\/[^/]+)\/git\/trees\/main$/u.exec(bare);
    if (m) {
      const fx = fixture.repos?.[m[1]];
      if (!fx || fx.tree === null || fx.tree === undefined) return { ok: false, error: 'HTTP 502' };
      return { ok: true, value: { tree: fx.tree.map((p) => ({ path: p, type: 'blob' })), truncated: fx.truncated === true } };
    }
    m = /^\/repos\/([^/]+\/[^/]+)\/issues\/(\d+)\/(comments|timeline|events|parent)$/u.exec(bare);
    if (m) {
      const fx = fixture.repos?.[m[1]] ?? {};
      const key = m[3] === 'parent' ? 'parents' : m[3];
      if (m[3] === 'parent') {
        const p = perCard(fx.parents, m[2], undefined);
        return p === null ? { ok: false, error: 'HTTP 502' } : p === undefined ? { ok: false, error: 'HTTP 404 Not Found' } : { ok: true, value: p };
      }
      const rows = perCard(fx[key], m[2], []);
      return rows === null ? { ok: false, error: 'HTTP 502' } : { ok: true, value: page(rows, query) };
    }
    m = /^\/repos\/([^/]+\/[^/]+)\/issues\/(\d+)$/u.exec(bare);
    if (m) {
      const fx = fixture.repos?.[m[1]] ?? {};
      const row = fx.rows?.[m[2]];
      if (row === null) return { ok: false, error: 'HTTP 502' };
      const found = row ?? (fx.issues ?? []).find((i) => i.number === Number(m[2]));
      return found ? { ok: true, value: found } : { ok: false, error: 'HTTP 404 Not Found' };
    }
    return { ok: false, error: `HTTP 404 Not Found (${bare})` };
  };
}

// ---------------------------------------------------------------------------
// CLI
// ---------------------------------------------------------------------------

const USAGE = [
  'backlog-review — the weekly lean backlog review\'s input (read-only; every close still goes through close-cards.mjs).',
  '',
  '  node scripts/pm/backlog-review.mjs [--repo OWNER/NAME]… [--json] [--fixture FILE] [--now ISO]',
  '  node scripts/pm/backlog-review.mjs --self-test',
  '',
  `  --repo   a repository to read (repeatable); default ${DEFAULT_REPOS.join(' and ')}.`,
  '  --json   the reading as one JSON document.',
  '  A full run reads a thread, a timeline, the label events and the parent per card: minutes. Under a foreground cap,',
  '  read one --repo per run; the count check is per repository either way.',
  '  Exits: 0 complete · 2 usage · 3 prerequisite (no repository readable) · 4 INCOMPLETE (a gap, named; the list printed).',
].join('\n');

export function parseArgs(argv) {
  const opts = { repos: [], json: false, fixture: null, nowMs: null, help: false };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    const eq = /^(--[a-z-]+)=(.*)$/u.exec(a);
    const flag = eq ? eq[1] : a;
    const take = () => (eq ? eq[2] : argv[++i]);
    if (flag === '--json' && !eq) opts.json = true;
    else if ((flag === '--help' || flag === '-h') && !eq) opts.help = true;
    else if (flag === '--repo') {
      const v = String(take() ?? '');
      if (!/^[\w.-]+\/[\w.-]+$/u.test(v)) return { error: `--repo must be OWNER/NAME, got \`${v}\`` };
      if (opts.repos.includes(v)) return { error: `--repo names \`${v}\` twice` };
      opts.repos.push(v);
    } else if (flag === '--fixture') {
      opts.fixture = take();
      if (!opts.fixture) return { error: '--fixture needs a file' };
    } else if (flag === '--now') {
      const v = take();
      opts.nowMs = Date.parse(String(v ?? ''));
      if (!Number.isFinite(opts.nowMs)) return { error: `--now must be an ISO time, got \`${v}\`` };
    } else return { error: `\`${a}\` is not an argument this tool takes` };
  }
  if (opts.repos.length === 0) opts.repos = [...DEFAULT_REPOS];
  return { opts };
}

export async function main(argv, deps = {}) {
  const parsed = parseArgs(argv);
  if (parsed.error) {
    console.error(`backlog-review: ${parsed.error}`);
    console.error(USAGE);
    return EXIT_USAGE;
  }
  const o = parsed.opts;
  if (o.help) {
    console.log(USAGE);
    return EXIT_OK;
  }
  let get = deps.get ?? ghApi;
  let nowMs = o.nowMs ?? deps.nowMs ?? Date.now();
  if (o.fixture) {
    let fixture;
    try {
      fixture = JSON.parse(readFileSync(o.fixture, 'utf8'));
    } catch (e) {
      console.error(`backlog-review: --fixture \`${o.fixture}\` could not be read as JSON (${e.message})`);
      return EXIT_USAGE;
    }
    get = fixtureGet(fixture);
    if (o.nowMs === null && fixture.now) nowMs = Date.parse(fixture.now);
  }
  const r = await review({ repos: o.repos, nowMs, get });
  if (r.prerequisite) {
    console.error(`${verdictLine(r)}\n${r.gaps.map((g) => `  · ${g}`).join('\n')}`);
    return EXIT_PREREQUISITE;
  }
  console.log(o.json ? JSON.stringify(renderJson(r), null, 2) : renderText(r));
  return r.complete ? EXIT_OK : EXIT_INCOMPLETE;
}

// ---------------------------------------------------------------------------
// Self-test — floor (battery names pinned) + handshake, copied from the landed shape
// ---------------------------------------------------------------------------

const REPO_ROOT = new URL('../../', import.meta.url);
/** The rule text that names this file; the self-test pins each phrase present, so neither can drift alone. */
export const DUTIES_PATH = '.claude/skills/pm-dispatch/references/triage-duties.md';
export const DUTIES_PHRASES = Object.freeze([
  '`node scripts/pm/backlog-review.mjs`',
  '至多提 30 张',
  '十张一组',
  '只备下一组',
  'child session',
  '`Paused lines`',
  '`Closed-as: paused-line · Reopen-when: <线> resumes`',
  '当轮清扫',
]);

const SELF_TEST_BATTERIES = Object.freeze({
  "the imports and the rule text: close-cards' classes are read, never re-spelled, and the duty names this file": 6,
  'the population: every open p3, and a p2 only when nobody but triage touched it for the idle window': 7,
  'the exclusions: the first reason met, counted and named, the kept classes from close-cards': 28,
  'the signals: parent, Restart-when, merged PRs, paths, If-never-done, Source and gate': 14,
  'evidence: the close class each machine signal points at, listed first': 13,
  'the Paused lines block: read from live triage posts, matched by label or epic, a malformed item named': 11,
  'the count check and the gaps: INCOMPLETE, never clean; one unreadable repository is a gap, all is a prerequisite': 11,
  'the CLI: usage, exits, text and JSON': 11,
});
const SELF_TEST_BATTERY_FLOOR = 8;
const UNATTRIBUTED_BATTERY = '(unattributed)';
const batteryCases = new Map();
let openBattery = null;
const battery = (name) => {
  openBattery = name;
};
let selfTestReachedVerdict = false;

const quiet = (fn) => async (...args) => {
  const log = console.log;
  const err = console.error;
  const out = [];
  console.log = (...a) => out.push(a.join(' '));
  console.error = (...a) => out.push(a.join(' '));
  try {
    return { code: await fn(...args), out: out.join('\n') };
  } finally {
    console.log = log;
    console.error = err;
  }
};

export async function selfTest() {
  const cases = [];
  const t = (name, actual, expected = true) => {
    const key = openBattery ?? UNATTRIBUTED_BATTERY;
    batteryCases.set(key, (batteryCases.get(key) ?? 0) + 1);
    const ok = JSON.stringify(actual) === JSON.stringify(expected);
    cases.push({ name, ok, detail: ok ? '' : `got ${JSON.stringify(actual)}, want ${JSON.stringify(expected)}` });
  };
  const OS = 'objectstack-ai/objectstack';
  const CLOUD = 'objectstack-ai/cloud';
  const NOW = Date.parse('2026-12-08T12:00:00Z');
  const ago = (days) => new Date(NOW - days * 86_400_000).toISOString();
  const BOT = { login: 'objectstack-fleet[bot]', type: 'Bot' };
  const HUMAN = { login: 'someone', type: 'User' };
  const TRIAGE = 'triage@hotlong · hotlong · session_01Q4EjjMnyLqJdzuktEmRPXH';
  const LANE = 'repo:objectstack@os-bill · os-bill · session_01ABCDEFGH';
  let n = 1000;
  const card = (labels, extra = {}) => ({ number: ++n, title: `card ${n}`, labels: labels.map((name) => ({ name })), created_at: ago(60), user: BOT, assignees: [], body: `${LANE}\n\nA fleet card.`, ...extra });
  const fleetEvents = (c) => labelNames(c).filter((l) => l.startsWith('priority:')).map((l) => ({ event: 'labeled', label: { name: l }, actor: BOT, created_at: c.created_at }));
  /** One repository's fixture, every card given fleet-set grade events unless the caller overrides them. */
  const repoFx = (issues, extra = {}) => ({ issues, tree: ['packages/spec/src/a.ts', 'scripts/pm/close-cards.mjs', 'docs/x.md'], ...extra, events: { ...Object.fromEntries(issues.map((c) => [c.number, fleetEvents(c)])), ...(extra.events ?? {}) } });
  const run = (repos, opts = {}) => review({ repos: Object.keys(repos), nowMs: NOW, get: fixtureGet({ seatPosts: 'seatPosts' in opts ? opts.seatPosts : [], repos }) });
  const one = async (issues, extra = {}, opts = {}) => (await run({ [OS]: repoFx(issues, extra) }, opts)).results[0];
  const nums = (rows) => rows.map((r) => r.card.number);
  const reasonOf = (res, c) => res.excluded.find((e) => e.card.number === c.number)?.reason ?? (res.candidates.some((x) => x.card.number === c.number) ? 'CANDIDATE' : 'OTHER');

  battery("the imports and the rule text: close-cards' classes are read, never re-spelled, and the duty names this file");
  {
    t('⭐ every close-cards kept class is an exclusion reason here, under its own name', KEPT_CLASSES.every((c) => EXCLUSION_REASONS.includes(`kept: ${c}`)), true);
    t("⭐ every evidence class is one of close-cards' LEAN_CLOSE_CLASSES", evidenceClassesOffList(), []);
    t('the exclusion reasons are frozen and name no reason twice', [Object.isFrozen(EXCLUSION_REASONS), new Set(EXCLUSION_REASONS).size === EXCLUSION_REASONS.length], [true, true]);
    const duties = readFileSync(new URL(DUTIES_PATH, REPO_ROOT), 'utf8');
    t('⭐ triage-duties.md carries every phrase this file is built for (a reworded duty reds here)', DUTIES_PHRASES.filter((p) => !duties.includes(p)), []);
    t('the idle window is the card\'s 21 days', IDLE_P2_DAYS, 21);
    t('both repositories by default', [...DEFAULT_REPOS], [OS, CLOUD]);
  }

  battery('the population: every open p3, and a p2 only when nobody but triage touched it for the idle window');
  {
    const p3 = card(['priority:p3']);
    const p2idle = card(['priority:p2'], { created_at: ago(40) });
    const p2human = card(['priority:p2'], { created_at: ago(40) });
    const p2triage = card(['priority:p2'], { created_at: ago(30) });
    const both = card(['priority:p2', 'priority:p3']);
    const high = card(['priority:p1', 'priority:p3']);
    const comments = {
      [p2human.number]: [{ body: 'still hurts', created_at: ago(5), user: HUMAN }],
      [p2triage.number]: [{ body: `${TRIAGE}\n\nTriage: lands in …`, created_at: ago(2), user: BOT }],
      [p2idle.number]: [{ body: `${LANE}\n\na note`, created_at: ago(25), user: BOT }],
    };
    const r = await one([p3, p2idle, p2human, p2triage, both, high], { comments });
    t('⭐ an open p3 is a candidate whatever its age', reasonOf(r, p3), 'CANDIDATE');
    t('⭐ a p2 whose newest non-triage comment is 25 days old is in', reasonOf(r, p2idle), 'CANDIDATE');
    t('⭐ a p2 a person commented on 5 days ago is out of the population, and says so', r.outOfPopulation.map((o) => [o.card.number, o.why]), [[p2human.number, 'p2 touched 5 day(s) ago, under 21']]);
    t('a triage comment is not a touch: a p2 with only a fresh triage audit is idle since its creation', [reasonOf(r, p2triage), r.candidates.find((c) => c.card.number === p2triage.number)?.idleDays, r.candidates.find((c) => c.card.number === p2triage.number)?.idleByComment], ['CANDIDATE', 30, false]);
    t('a card carrying p2 and p3 is listed twice and read once, at p2', [r.listed.p3 + r.listed.p2 - r.listed.cards, r.candidates.find((c) => c.card.number === both.number)?.grade], [1, 'p2']);
    t('a card that also carries p1 is excluded with that reason', reasonOf(r, high), 'graded above p2 as well');
    t('⭐ the accounting holds: listed = out + excluded + unjudged + candidates', r.listed.cards, r.outOfPopulation.length + r.excluded.length + r.unjudged.length + r.candidates.length);
  }

  battery('the exclusions: the first reason met, counted and named, the kept classes from close-cards');
  {
    const assigned = card(['priority:p3'], { assignees: [{ login: 'os-bill' }] });
    const dispatched = card(['priority:p3', 'pm:dispatched']);
    const retriage = card(['priority:p3', 'pm:retriage']);
    const decision = card(['priority:p3', DECISION_INBOX_LABEL]);
    const epic = card(['priority:p3', 'pm:epic']);
    const claimed = card(['priority:p3']);
    const released = card(['priority:p3']);
    const maint = card(['priority:p3'], { body: 'Filing gate: ③ maintainer-directed · Source: maintainer, verbatim: 「这个要做」' });
    const keptOpen = card(['priority:p3']);
    const security = card(['priority:p3', 'security']);
    const evalCard = card(['priority:p3'], { body: `${LANE}\n\nThe scorer in docs/qa/scenarios is off.` });
    const handSet = card(['priority:p3']);
    const epicChild = card(['priority:p3']);
    const openPr = card(['priority:p3']);
    const mailbox = card(['priority:p3']);
    const claim = { body: `${LANE}\n\nClaim: round 1\nBranch: claude/issue-1-x`, created_at: ago(10) };
    const xref = (number, labels = []) => ({ event: 'cross-referenced', source: { issue: { number, state: 'open', pull_request: {}, labels: labels.map((name) => ({ name })), body: 'x' } } });
    const r = await one([assigned, dispatched, retriage, decision, epic, claimed, released, maint, keptOpen, security, evalCard, handSet, epicChild, openPr, mailbox], {
      comments: {
        [claimed.number]: [claim],
        [released.number]: [claim, { body: 'Release: session gone · back to queue', created_at: ago(9) }],
        [keptOpen.number]: [{ body: `${TRIAGE}\n\nKept open · the maintainer wants it`, created_at: ago(3) }],
      },
      events: { [handSet.number]: [{ event: 'labeled', label: { name: 'priority:p3' }, actor: HUMAN, created_at: ago(50) }] },
      parents: { [epicChild.number]: { number: 77, state: 'open', labels: [{ name: 'pm:epic' }], repository_url: `https://api.github.com/repos/${OS}` } },
      timeline: { [openPr.number]: [xref(501)], [mailbox.number]: [xref(502, ['pm:mailbox'])] },
    });
    t('an assignee excludes', reasonOf(r, assigned), 'assigned');
    t('pm:dispatched excludes', reasonOf(r, dispatched), 'pm:dispatched');
    t('pm:retriage excludes', reasonOf(r, retriage), 'pm:retriage (a summons is outstanding)');
    t('the decision box excludes: the maintainer\'s', reasonOf(r, decision), `${DECISION_INBOX_LABEL} (the maintainer's)`);
    t('a parent card excludes', reasonOf(r, epic), 'a parent card (pm:epic / tracking)');
    t('⭐ a live Claim: excludes', reasonOf(r, claimed), 'claimed (a Claim: not followed by a Release:)');
    t('a Release: after the Claim: frees it', reasonOf(r, released), 'CANDIDATE');
    t('⭐ kept: a gate-③ body quoting the maintainer (close-cards\' keepReasons)', reasonOf(r, maint), 'kept: maintainer-source');
    t('⭐ kept: a `Kept open ·` record on the thread', reasonOf(r, keptOpen), 'kept: kept-open');
    t('kept: the security label', reasonOf(r, security), 'kept: security');
    t('kept: an eval path in the body', reasonOf(r, evalCard), 'kept: eval');
    t('⭐ kept: a grade a person set (the label events read through readKeepSignals)', reasonOf(r, handSet), 'kept: hand-set-grade');
    t('⭐ kept: the child of an open pm:epic (the parent read)', reasonOf(r, epicChild), 'kept: epic-child');
    t('⭐ an open PR referencing it excludes; a pm:mailbox PR does not', [reasonOf(r, openPr), reasonOf(r, mailbox)], ['an open PR references it', 'CANDIDATE']);
    const bodyKept = await one([card(['priority:p3'], { body: 'Source: maintainer — 「做」' })]);
    t('a kept class the body or thread shows is judged before the timeline and keep reads are bought', [bodyKept.excluded[0]?.reason, bodyKept.reads.timelines, bodyKept.reads.keepSignals], ['kept: maintainer-source', 0, 0]);
    const closedAs = { body: `${TRIAGE}\n\nClosed-as: delivered · Reopen-when: the fix regresses`, created_at: ago(10) };
    const reopened = { event: 'reopened', actor: HUMAN, created_at: ago(5) };
    const [ro, roLabel, halfClose, oldReopen, prAndHand] = [card(['priority:p3']), card(['priority:p3', 'lean-close']), card(['priority:p3']), card(['priority:p3']), card(['priority:p3'])];
    const r2 = await one([ro, roLabel, halfClose, oldReopen, prAndHand], {
      comments: { [ro.number]: [closedAs], [halfClose.number]: [closedAs], [oldReopen.number]: [closedAs] },
      timeline: { [ro.number]: [{ event: 'closed', created_at: ago(10) }, reopened], [roLabel.number]: [reopened], [oldReopen.number]: [{ ...reopened, created_at: ago(20) }], [prAndHand.number]: [xref(503)] },
      events: { [prAndHand.number]: [{ event: 'labeled', label: { name: 'priority:p3' }, actor: HUMAN, created_at: ago(50) }] },
    });
    t('⭐ a card reopened by a person after a Closed-as: comment of another class than paused-line is excluded under its own reason, naming who reopened it', [reasonOf(r2, ro), r2.excluded.find((e) => e.card.number === ro.number)?.detail], [REOPENED_REASON, `someone reopened it ${ago(5).slice(0, 10)}`]);
    t('⭐ a reopened card still carrying `lean-close` is excluded the same way', reasonOf(r2, roLabel), REOPENED_REASON);
    t('a Closed-as: comment with no reopen after it (a half-written close) is not a reopen', [reasonOf(r2, halfClose), reasonOf(r2, oldReopen)], ['CANDIDATE', 'CANDIDATE']);
    t('⭐ the order printed is the order judged: a kept class from the paid reads counts before an open PR', reasonOf(r2, prAndHand), 'kept: hand-set-grade');
    t('reopenAfterLeanClose: no Closed-as: comment and no lean-close label is never a reopen', reopenAfterLeanClose(card(['priority:p3']), [], [reopened]), null);
    // The line-resume reopen (triage-duties.md: 线恢复 ⇒ 重开) is triage's own, not the maintainer's override.
    const pausedClose = { body: `${TRIAGE}\n\nClosed-as: paused-line · Reopen-when: Developer Edition resumes`, created_at: ago(10) };
    const botReopen = { event: 'reopened', actor: BOT, created_at: ago(5) };
    const devPost = [{ number: 39279, title: '[PM seat] triage@hotlong — 🟢 hotlong', body: '## Paused lines\n- Developer Edition · 「暂停」 cloud#5155 · labels: `area:devedition` · paused' }];
    const [resumedBot, stillPausedBot, stillPausedHuman, resumedHuman, laterDelivered] = [
      card(['priority:p3', 'area:devedition']), card(['priority:p3', 'area:devedition']), card(['priority:p3', 'area:devedition']), card(['priority:p3']), card(['priority:p3']),
    ];
    const tl = (ev) => [{ event: 'closed', created_at: ago(10) }, { ...ev }];
    const r3 = await one([stillPausedBot, stillPausedHuman, resumedHuman, laterDelivered], {
      comments: { [stillPausedBot.number]: [pausedClose], [stillPausedHuman.number]: [pausedClose], [resumedHuman.number]: [pausedClose], [laterDelivered.number]: [{ ...pausedClose, created_at: ago(30) }, closedAs] },
      timeline: { [stillPausedBot.number]: tl(botReopen), [stillPausedHuman.number]: tl(reopened), [resumedHuman.number]: tl(reopened), [laterDelivered.number]: tl(botReopen) },
    }, { seatPosts: devPost });
    // N5: a person overrode an earlier delivered close; a paused-line close and its resume followed.
    const earlierOverride = card(['priority:p3', 'area:devedition']);
    const r4 = await one([resumedBot, earlierOverride], {
      comments: { [resumedBot.number]: [pausedClose], [earlierOverride.number]: [{ ...closedAs, created_at: ago(40) }, { ...pausedClose, created_at: ago(20) }] },
      timeline: {
        [resumedBot.number]: tl(botReopen),
        [earlierOverride.number]: [{ event: 'closed', created_at: ago(40) }, { ...reopened, created_at: ago(35) }, { event: 'closed', created_at: ago(20) }, { ...botReopen }],
      },
    });
    t('⭐ S4: a paused-line close the fleet bot reopened (its line resumed) is not excluded: triage\'s own reopen', reasonOf(r4, resumedBot), 'CANDIDATE');
    t('⭐ S5: a fleet-bot reopen of a paused-line close while the post still lists the line is the override (seats write through the bot)', reasonOf(r3, stillPausedBot), REOPENED_REASON);
    t('⭐ S4 edge: a person reopening a paused-line close while its line is still listed paused is the override', reasonOf(r3, stillPausedHuman), REOPENED_REASON);
    t('⭐ S4 edge: a person reopening a paused-line close whose line is off the paused list is the resume (a seat on a shared account)', reasonOf(r3, resumedHuman), 'CANDIDATE');
    t('S4: the NEWEST Closed-as: class decides — a delivered close after a paused-line one, reopened by the fleet bot, is the override', reasonOf(r3, laterDelivered), REOPENED_REASON);
    t('⭐ N5: an override of an earlier close of another class is not forgotten behind a later paused-line close and its resume', [reasonOf(r4, earlierOverride), r4.excluded.find((e) => e.card.number === earlierOverride.number)?.detail], [REOPENED_REASON, `someone reopened it ${ago(35).slice(0, 10)}`]);
    t('S4: a bare lean-close label (no class) reopened by the fleet bot stays the override', reopenAfterLeanClose(card(['priority:p3', 'lean-close']), [], [botReopen]) !== null, true);
    const groups = exclusionGroups(r);
    t('the groups are printed in the declared order with their cards', [groups[0].reason, groups[0].refs, groups.reduce((s, g) => s + g.refs.length, 0)], ['assigned', [`#${assigned.number}`], r.excluded.length]);
  }

  battery('the signals: parent, Restart-when, merged PRs, paths, If-never-done, Source and gate');
  {
    const c = card(['priority:p3'], {
      body: `${LANE}\n\nFiling gate: ② · Source: lane\n\nThe check in \`packages/spec/src/a.ts:12\` and scripts/pm/gone.mjs, see https://github.com/x/y/blob/main/docs/x.md and /repos/o/r.\nIf-never-done: nothing breaks`,
    });
    const r = await one([c], {
      comments: { [c.number]: [{ body: `${TRIAGE}\n\nRestart-when: cloud#44 lands and #45 closes`, created_at: ago(20) }, { body: `${TRIAGE}\n\nIf-never-done: the import stays slow`, created_at: ago(19) }] },
      parents: { [c.number]: { number: 90, state: 'closed', state_reason: 'completed', repository_url: `https://api.github.com/repos/${OS}` } },
      rows: { 45: { number: 45, state: 'open' } },
      timeline: {
        [c.number]: [
          { event: 'cross-referenced', source: { issue: { number: 600, state: 'closed', pull_request: { merged_at: ago(3) }, body: `Part of #${c.number}`, repository_url: `https://api.github.com/repos/${OS}` } } },
          { event: 'cross-referenced', source: { issue: { number: 601, state: 'closed', pull_request: { merged_at: null }, body: `Fixes #${c.number}`, repository_url: `https://api.github.com/repos/${OS}` } } },
          { event: 'cross-referenced', source: { issue: { number: 602, state: 'closed', pull_request: { merged_at: ago(3) }, body: `Fixes #${c.number}`, repository_url: `https://api.github.com/repos/${CLOUD}` } } },
        ],
      },
    }, {});
    const s = r.candidates[0]?.signals;
    t('the parent is read with its state and reason', s?.parent, { key: `${OS}#90`, state: 'closed', reason: 'completed', notPlanned: false });
    t('⭐ the newest Restart-when: line is read and every card it names is looked up, cross-repo included', s?.restartWhen?.targets.map((x) => [x.key, x.state]), [[`${CLOUD}#44`, 'unread'], [`${OS}#45`, 'open']]);
    t('…and an unreadable Restart-when: target is a gap', r.gaps.some((g) => g.includes(`Restart-when: target ${CLOUD}#44 could not be read`)), true);
    t('⭐ a merged Part of PR is a signal; an unmerged Fixes PR and a PR in another repository are not', s?.mergedPrs, [{ number: 600, relation: 'part of' }]);
    t('⭐ the paths the body names: a trailing :LINE dropped, a URL and an API path are not paths', s?.paths.named, ['packages/spec/src/a.ts', 'scripts/pm/gone.mjs']);
    t('…and the absent one is named', s?.paths.absent, ['scripts/pm/gone.mjs']);
    t('⭐ the newest If-never-done: value wins over the body\'s', s?.ifNeverDone, 'the import stays slow');
    t('Source: and Filing gate: are read', [s?.source, s?.gate], ['lane', '②']);
    t('none of these is machine evidence on its own', r.candidates[0]?.evidence, null);
    t('cardRefs: owner/name#N, name#N and #N', cardRefs('see objectstack-ai/cloud#1, hotcrm#2 and #3; not abc#def or x/#4', OS), [`${CLOUD}#1`, 'objectstack-ai/hotcrm#2', `${OS}#3`]);
    const idx = { ok: true, index: treeIndex({ tree: [{ path: 'ui/app-shell/src/console/AppContent.tsx' }, { path: 'packages/a.ts' }] }) };
    const moved = judgePaths(namedPaths('`ui/app-shell/src/AppContent.tsx` and packages/gone.ts', idx.index.top), OS, new Map([[OS, idx]]));
    t('⭐ a path whose file name is elsewhere on the tree is a move, not absent — and not evidence', [moved.absent, moved.moved, evidenceOf({ mergedPrs: [], parent: null, restartWhen: null, paths: { ...moved, named: ['ui/app-shell/src/AppContent.tsx'], absent: [] }, pausedLine: null })], [['packages/gone.ts'], [{ path: 'ui/app-shell/src/AppContent.tsx', now: ['ui/app-shell/src/console/AppContent.tsx'] }], null]);
    t('a pattern is not a path: a glob, a template, a trailing joiner', namedPaths('packages/drivers/driver-* and packages/{a,b} and packages/x_ and packages/a.ts', new Set(['packages'])), ['packages/a.ts']);
    t('the Source phrase stops at its first separator', sourceAndGate('Part of #1. Source: the card thread\'s report on PR #2. More.').source, "the card thread's report on PR #2");
    t('a keyed line is read past a list marker and emphasis, and only at a line start', [keyedLineValue('- **Restart-when:** #9 lands', 'Restart-when'), keyedLineValue('the Restart-when: #9', 'Restart-when')], ['#9 lands', null]);
  }

  battery('evidence: the close class each machine signal points at, listed first');
  {
    const plain = card(['priority:p3'], { created_at: ago(200) });
    const delivered = card(['priority:p3']);
    const goneParent = card(['priority:p3']);
    const goneRestart = card(['priority:p3'], { body: `${LANE}\n\nRestart-when: #70 resumes` });
    const gonePaths = card(['priority:p3'], { body: `${LANE}\n\nscripts/pm/gone.mjs and scripts/pm/old.mjs` });
    const halfPaths = card(['priority:p3'], { body: `${LANE}\n\nscripts/pm/gone.mjs and scripts/pm/close-cards.mjs` });
    const elsewhere = card(['priority:p3'], { body: `${LANE}\n\ndocs/cloud-only.md` });
    const pausedCard = card(['priority:p3', 'area:devedition']);
    const pausedOutside = card(['priority:p3', 'area:devedition'], { user: HUMAN, body: 'Filed from outside the fleet.' });
    const pausedTopic = card(['priority:p3', 'area:devedition'], { body: `${LANE}\n\nSource: topic #5155` });
    const createCard = card(['priority:p3'], { body: `${LANE}\n\nWhat to change: \`scripts/pm/fresh-tool.mjs\`, a wrapper that reads the board and the seat posts, then prints a new summary.` });
    const createZh = card(['priority:p3'], { body: `${LANE}\n\n新增 scripts/pm/fresh-zh.mjs,读座位贴。` });
    const merged = { event: 'cross-referenced', source: { issue: { number: 700, state: 'closed', pull_request: { merged_at: ago(2) }, body: `Closes #${delivered.number}`, repository_url: `https://api.github.com/repos/${OS}` } } };
    const seatPosts = [{ number: 39279, title: '[PM seat] triage@hotlong — 🟢 hotlong', body: '## Paused lines\n- Developer Edition · 「下线」 cloud#5155 · labels: `area:devedition` · retired' }];
    const res = await run({
      [OS]: repoFx([plain, delivered, goneParent, goneRestart, gonePaths, halfPaths, elsewhere, pausedCard, pausedOutside, pausedTopic, createCard, createZh], {
        timeline: { [delivered.number]: [merged] },
        parents: { [goneParent.number]: { number: 71, state: 'closed', state_reason: 'not_planned' } },
        rows: { 70: { number: 70, state: 'closed', state_reason: 'not_planned' } },
      }),
      [CLOUD]: repoFx([], { tree: ['docs/cloud-only.md'] }),
    }, { seatPosts });
    const r = res.results[0];
    const ev = (c) => {
      const row = r.candidates.find((x) => x.card.number === c.number);
      return row ? row.evidence : 'MISSING';
    };
    t('⭐ a merged PR that closes it is `delivered`', ev(delivered), 'delivered');
    t('⭐ a parent closed not_planned is `premise-gone`', ev(goneParent), 'premise-gone');
    t('⭐ a Restart-when: target closed not_planned is `premise-gone`', ev(goneRestart), 'premise-gone');
    t('every named path absent is `premise-gone`; one of two absent is not evidence', [ev(gonePaths), ev(halfPaths)], ['premise-gone', null]);
    t('⭐ a path present in the other repository read is never absent', [ev(elsewhere), r.candidates.find((x) => x.card.number === elsewhere.number)?.signals.paths.elsewhere], [null, ['docs/cloud-only.md']]);
    t('⭐ a card on a paused line is `paused-line`', ev(pausedCard), 'paused-line');
    t('⭐ R3 is fleet cards: one filed from outside the fleet, or Source: topic, on a paused line carries no mark', [ev(pausedOutside), ev(pausedTopic)], [null, null]);
    const rowOf = (c) => r.candidates.find((x) => x.card.number === c.number);
    t('⭐ a path the body asks to create is not premise-gone evidence, and the row says why', [ev(createCard), rowOf(createCard)?.signals.paths.created, signalText(rowOf(createCard)).includes('1 named as to be created (not evidence)')], [null, ['scripts/pm/fresh-tool.mjs'], true]);
    t('…the same for 新增 near the path; a sentence naming a deleted file is still evidence', [ev(createZh), createIntentPaths('The check in scripts/pm/gone.mjs was deleted.', ['scripts/pm/gone.mjs'])], [null, []]);
    const text = renderText(res);
    t('⭐ a path-ground premise-gone row carries the string-match caution on the row itself', text.split('\n').some((l) => l.includes(`#${gonePaths.number} ·`) && l.includes(`evidence: premise-gone (every named path is absent — ${PATH_CAUTION})`)), true);
    t('a platform-state ground carries no path caution', text.split('\n').some((l) => l.includes(`#${goneParent.number} ·`) && l.includes('evidence: premise-gone (its parent closed not_planned)')), true);
    t('the strongest evidence names the class: delivered over premise-gone over paused-line', evidenceOf({ mergedPrs: [{ relation: 'closes' }], parent: { notPlanned: true }, restartWhen: null, paths: { named: [], absent: [] }, pausedLine: { name: 'x' } }), 'delivered');
    const firstPlain = r.candidates.findIndex((c) => c.evidence === null);
    t('⭐ the evidence cards come first, then the plain cards with the longest idle first', [r.candidates.slice(0, firstPlain).length, r.candidates.slice(firstPlain).every((c) => c.evidence === null), r.candidates[firstPlain]?.card.number], [5, true, plain.number]);
  }

  battery('the Paused lines block: read from live triage posts, matched by label or epic, a malformed item named');
  {
    const body = [
      'stub', '## Paused lines',
      '- Developer Edition · 「开发者版下线」 cloud#5155 · labels: `area:devedition` · epic: cloud#4039 · retired',
      '- Marketplace connectors · 「连接器应用，暂停」 cloud#3353 · labels: `connector`, `marketplace` · paused',
      '- Starter · 「starter 现在不是重点了」 · labels: `area:starter` · on ice',
      '- MCP stdio build · 「…」 · paused',
      '## Next section', '- not a line · labels: `x` · paused',
    ].join('\n');
    const parsed = parsePausedBlock(body, { post: 1 });
    t('⭐ two good lines, with their labels, epics and status', parsed.lines.map((l) => [l.name, l.status, l.labels, l.epics]), [['Developer Edition', 'retired', ['area:devedition'], [`${CLOUD}#4039`]], ['Marketplace connectors', 'paused', ['connector', 'marketplace'], []]]);
    t('the source field is kept for the reader', parsed.lines[0].source, '「开发者版下线」 cloud#5155');
    t('⭐ an item whose last field is no status word is malformed, and says why', parsed.malformed[0]?.why, 'its last field is `on ice`, not `paused` or `retired`');
    t('⭐ an item naming neither labels: nor epic: is malformed', parsed.malformed[1]?.why, 'it names neither `labels:` nor `epic:`, so no card can be found on it');
    t('the block ends at the next heading', parsed.lines.some((l) => l.name === 'not a line'), false);
    t('only a live triage seat post is read', [isLiveTriagePost({ title: '[PM seat] triage@hotlong — 🟢 hotlong' }), isLiveTriagePost({ title: '[PM seat] triage · seat 2 — ⏳ vacant' }), isLiveTriagePost({ title: '[PM seat] repo:objectstack@x — 🟢 x' }), isLiveTriagePost({ title: '[PM seat] triagex — 🟢' })], [true, false, false, false]);
    const byEpic = card(['priority:p3']);
    const byLabel = card(['priority:p3', 'marketplace']);
    const posts = [
      { number: 39279, title: '[PM seat] triage@hotlong — 🟢 hotlong', body },
      { number: 38000, title: '[PM seat] repo:objectstack@x — 🟢 x', body: '## Paused lines\n- Other · labels: `area:ux` · paused' },
    ];
    const res = await run({ [OS]: repoFx([byEpic, byLabel], { parents: { [byEpic.number]: { number: 4039, state: 'open', labels: [], repository_url: `https://api.github.com/repos/${CLOUD}` } } }) }, { seatPosts: posts });
    const line = (c) => res.results[0].candidates.find((x) => x.card.number === c.number)?.signals.pausedLine;
    t('⭐ a card whose sub-issue parent is a listed cross-repo epic is on that line', line(byEpic), { name: 'Developer Edition', status: 'retired' });
    t('a card carrying a listed label is on that line', line(byLabel), { name: 'Marketplace connectors', status: 'paused' });
    t('⭐ a malformed item makes the run INCOMPLETE, named; a non-triage post is not read', [res.complete, res.gaps.filter((g) => g.includes('Paused lines item on #39279')).length, res.paused.posts], [false, 2, [39279]]);
    const twice = await run({ [OS]: repoFx([]) }, { seatPosts: [{ number: 1, title: '[PM seat] triage@a — 🟢 a', body: '## Paused lines\n- Starter · labels: `area:starter` · paused' }, { number: 2, title: '[PM seat] triage@b — 🟢 b', body: '## Paused lines\n- starter · labels: `area:starter` · paused' }] });
    t('a line two live triage posts both list is read once, from the first', [twice.paused.lines.length, twice.paused.lines[0].post, twice.paused.posts], [1, 1, [1, 2]]);
    const none = await run({ [OS]: repoFx([card(['priority:p3'])]) }, { seatPosts: [{ number: 39279, title: '[PM seat] triage@hotlong — 🟢 hotlong', body: 'stub' }] });
    t('⭐ no block on any live triage post is said once, loudly, and is not a gap', [none.complete, renderText(none).includes('no `Paused lines` block on any live triage seat post (#39279)')], [true, true]);
  }

  battery('the count check and the gaps: INCOMPLETE, never clean; one unreadable repository is a gap, all is a prerequisite');
  {
    const a = card(['priority:p3']);
    const b = card(['priority:p3']);
    const clean = await run({ [OS]: repoFx([a, b]) });
    t('a reconciled run with every card judged is COMPLETE', [clean.complete, clean.gaps], [true, []]);
    const gap = await run({ [OS]: repoFx([a, b], { totals: { 'priority:p3': 5 } }) });
    t('⭐ a walk short of the platform count is INCOMPLETE, naming both numbers', [gap.complete, gap.gaps[0]], [false, `the walk returned 2 open \`priority:p3\` issue(s) in ${OS} and the platform counts 5`]);
    const noCount = await run({ [OS]: repoFx([a], { totals: null }) });
    t('an unreadable platform count is INCOMPLETE, never assumed equal', [noCount.complete, noCount.gaps.length > 0 && noCount.gaps[0].includes('could not be read')], [false, true]);
    const thread = await run({ [OS]: repoFx([a, b], { comments: { [a.number]: null } }) });
    t('⭐ an unreadable thread leaves the card UNJUDGED — neither excluded nor proposed — and the run INCOMPLETE', [thread.complete, nums(thread.results[0].unjudged), nums(thread.results[0].candidates)], [false, [a.number], [b.number]]);
    const tl = await run({ [OS]: repoFx([a], { timeline: { [a.number]: null } }) });
    t('⭐ an unreadable timeline is unjudged: an open PR is never assumed absent', [tl.complete, nums(tl.results[0].unjudged)], [false, [a.number]]);
    const par = await run({ [OS]: repoFx([a], { parents: { [a.number]: null } }) });
    t('⭐ an unreadable parent is unjudged: a keep is never decided on an unread signal', [par.complete, par.results[0].unjudged[0]?.why], [false, 'the sub-issue parent could not be read, and a keep is never decided on an unread signal']);
    const trunc = await run({ [OS]: repoFx([a], { truncated: true }) });
    t('a truncated tree is a gap and the path signal reads unread', [trunc.complete, trunc.results[0].candidates[0].signals.paths.judged, signalText(trunc.results[0].candidates[0]).includes('paths unread')], [false, false, true]);
    const seat = await run({ [OS]: repoFx([a]) }, { seatPosts: null });
    t('unreadable seat posts are a gap: the paused-line signal is unread, not empty', [seat.complete, seat.gaps[0]?.includes('triage seat posts could not be read')], [false, true]);
    const half = await run({ [OS]: repoFx([a]), [CLOUD]: { issues: null } });
    t('⭐ one repository the token cannot read is INCOMPLETE, the other still read', [half.prerequisite, half.complete, half.results[0].candidates.length, half.gaps.some((g) => g.startsWith(`${CLOUD} was not read`))], [false, false, 1, true]);
    const none = await run({ [OS]: { issues: null } });
    t('no repository readable is a prerequisite', none.prerequisite, true);
    t('the reads are counted', [clean.results[0].reads.threads, clean.results[0].reads.timelines, clean.results[0].reads.keepSignals], [2, 2, 2]);
  }

  battery('the CLI: usage, exits, text and JSON');
  {
    t('both repositories by default; --repo narrows and repeats', [parseArgs([]).opts.repos, parseArgs(['--repo', OS]).opts.repos, parseArgs([`--repo=${OS}`, '--repo', CLOUD]).opts.repos], [[OS, CLOUD], [OS], [OS, CLOUD]]);
    t('a repository named twice, a malformed one, an unknown flag and a bad --now are usage errors', [parseArgs(['--repo', OS, '--repo', OS]).error?.includes('twice'), Boolean(parseArgs(['--repo', 'x']).error), Boolean(parseArgs(['--limit', '3']).error), Boolean(parseArgs(['--now', 'soon']).error)], [true, true, true, true]);
    const kept = card(['priority:p3', 'security']);
    const cand = card(['priority:p3']);
    const fx = { seatPosts: [], repos: { [OS]: repoFx([kept, cand]) } };
    const ok = await quiet(main)(['--repo', OS], { get: fixtureGet(fx), nowMs: NOW });
    t('⭐ a complete run exits 0 and prints the COMPLETE verdict last', [ok.code, ok.out.trim().split('\n').at(-1)], [EXIT_OK, `backlog-review COMPLETE — 1 candidate(s) over 1 repository`]);
    t('⭐ the exclusions print by reason with their count and cards', ok.out.includes(`  kept: security · 1: #${kept.number}`), true);
    t('the candidate row and its signal line are printed', [ok.out.includes(`  #${cand.number} · p3 · no area · age 60d · idle 60d`), ok.out.includes('If-never-done: absent')], [true, true]);
    const js = await quiet(main)(['--repo', OS, '--json'], { get: fixtureGet(fx), nowMs: NOW });
    const doc = JSON.parse(js.out);
    t('--json carries the groups, the candidates and the verdict', [doc.complete, doc.results[0].excluded, doc.results[0].candidates.map((c) => c.number), doc.verdict.startsWith('backlog-review COMPLETE')], [true, [{ reason: 'kept: security', count: 1, cards: [`#${kept.number}`] }], [cand.number], true]);
    const inc = await quiet(main)(['--repo', OS], { get: fixtureGet({ seatPosts: [], repos: { [OS]: repoFx([cand], { totals: { 'priority:p3': 9 } }) } }), nowMs: NOW });
    t('⭐ an INCOMPLETE run exits 4, names the gap and still prints the list', [inc.code, inc.out.includes('Gaps:'), inc.out.includes(`#${cand.number} · p3`), inc.out.includes('backlog-review INCOMPLETE')], [EXIT_INCOMPLETE, true, true, true]);
    const down = await quiet(main)(['--repo', OS], { get: () => ({ ok: false, error: 'HTTP 403' }), nowMs: NOW });
    t('no readable repository exits 3, a usage error 2', [down.code, (await quiet(main)(['--bogus'])).code], [EXIT_PREREQUISITE, EXIT_USAGE]);
    t('--help exits 0 with the usage', (await quiet(main)(['--help'])).code, EXIT_OK);
    t('a vanished fixture file is a usage error, never an empty board', (await quiet(main)(['--fixture', '/nonexistent/fixture.json'])).code, EXIT_USAGE);
    t('the verdict line for a prerequisite says nothing was judged', verdictLine({ prerequisite: true }).includes('Nothing was judged'), true);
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
    console.error(`✗ backlog-review self-test: ${failed.length} of ${cases.length} case(s) failed${floor.length ? `, ${floor.length} floor breach(es)` : ''}.`);
    selfTestReachedVerdict = true;
    return EXIT_SELF_TEST_FAILED;
  }
  console.log(`✓ backlog-review self-test: ${cases.length} cases pass across ${declared.length} batteries — offline, no network.`);
  selfTestReachedVerdict = true;
  return EXIT_OK;
}

if (isEntrypoint(import.meta.url)) {
  const argv = process.argv.slice(2);
  if (argv.includes('--self-test')) {
    selfTest().then((code) => {
      if (!selfTestReachedVerdict) {
        console.error('\n✗ backlog-review self-test: selfTest() returned without reaching its verdict, so no success line was\nprinted. Exiting 0 here would report a self-test that never finished as one that passed.\n');
        process.exit(1);
      }
      process.exit(code);
    });
  } else {
    main(argv).then((code) => process.exit(code));
  }
}
