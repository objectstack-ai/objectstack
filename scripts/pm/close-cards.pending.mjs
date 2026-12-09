// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * close-cards.pending — the pending list: an approved close the skip matrix held is recorded on the seat post
 * and re-driven every round (`--pending-post`, `--retry-pending`). A sibling module of `close-cards.mjs`
 * (`.claude/agents/os-dev.md`: a new concern in a file over 1,000 lines goes to a sibling module). That file —
 * the door: its CLI, the skip matrix, the three steps — imports and re-exports every name here, and its
 * `PENDING_BATTERY` pins this file. No entrypoint: nothing runs on import.
 *
 * ⛔ This file never imports `close-cards.mjs`, which imports it. What it needs from there — the three-step
 * closure (`closeRows`), the post-stamped child, the REST transport, the thread read, the exits and
 * `pm:retriage` — is handed in once (`pendingFlow`), and the door exports what that returns under the names
 * its importers already call.
 *
 * ## The pending list — an approved close the matrix held is retried, never remembered
 *
 * A skip is right and it is not the end of the approval: on 2026-12-08 seven
 * approved closes and one fold sat behind an open PR in a session's notes,
 * which no later session reads. With `--pending-post [OWNER/NAME#]N` (the
 * triage seat names its seat post), every row the matrix holds on an OPEN card
 * is appended there as ONE block (`## close-cards pending`), through
 * post-stamped as a child and signed with the rows' own seat signature: one
 * `Pending-close:` line per row — the card, the reason, the approving words
 * (the comment's `Ruling-ref:` quotation, else its `Closed-as:` line), the
 * skip reason, the card state it was approved under (`cardFingerprint`:
 * open, assignees, pm-state, `pm:retriage`) and the comment itself in base64,
 * so no stamp token in it is rendered on the post. A card that is not open
 * owes nothing and is not recorded; a dry run records nothing; a run with no
 * pending post says its held rows are on no list.
 *
 * `--retry-pending --pending-post N --session S` reads the list back (a card
 * recorded twice keeps its newest row and its oldest time) and re-reads each
 * card live: closed by any door → the row leaves; a state other than the one
 * approved (it gained an assignee, its pm-state moved) → the row leaves with a
 * note and ⛔ the card is not closed. Otherwise the stored comment, re-signed
 * by S, runs through this same tool as one plan row, the open-PR skip ON:
 * ⛔ `--retry-pending` refuses `--no-skip-pr-referenced`, `--stateless`,
 * `--expect-state` and `--plan`, so no spelling closes a row around a skip. The
 * rows that leave are appended as ONE `## close-cards pending — resolved`
 * block; the run ends `Pending: N · over 48h: M (…)`, the count the round
 * record carries and the rows `triage-duties.md` pushes to the maintainer.
 *
 * ## Only an approval is recorded, and only the seat's own signed blocks are read
 *
 * ⛔ A kept-class skip (`judgeKeptClasses`, skip row 6) is NOT recorded: the
 * tool has just said it does not close that card on the fleet's word, so the
 * row holds no approval to retry — it is said, and stays off the list. Only a
 * row held by the ordinary matrix (an open PR, an assignee, a state) is one.
 * A row recorded that way can still meet a kept class later (the matrix judges
 * the open PR before the kept classes): when the re-drive's skip is kept, the
 * row leaves as `dropped` with the class named — ⛔ never closed, never left
 * pending to reach the 48h push.
 *
 * The seat post is a public thread anyone can comment on, so the list binds
 * every block to its writer before a row is read (the convention
 * `check-governed-queue-guard.mjs` holds for records the fleet acts on,
 * `recordAuthorTrusted` over `recordTrustedAuthors`: the relay's identity and
 * `GOVERNED_APPROVERS`, ⛔ never a second login list). A record or resolved
 * block posted by any other author, or opening with no seat signature, is
 * IGNORED — named by the run, never read: it can neither add a row nor remove
 * one. A record row is refused, by name and never closed, when its comment is
 * not signed by the block's own seat (`LANE@ACCOUNT`), or when its card, repo,
 * reason or mode fails the check the plan path makes (`pendingRowRefusal`:
 * `OWNER/NAME`, a close reason, `stateless` or a pm-state label). A resolved
 * row removes a card only when its block's seat is the seat that recorded it.
 * `--retry-pending` and `--withdraw-pending` name THIS run's seat (`--seat
 * LANE@ACCOUNT`), and a block signed by any other seat is IGNORED, by name: a
 * seat never reads, retries or withdraws another seat's rows.
 *
 * `--withdraw-pending [OWNER/NAME#]N --pending-post N --session S` drops a row
 * whose approval was withdrawn: the row must be on the list (one that is not
 * refuses the whole call, nothing written), and it leaves as `withdrawn` in a
 * resolved block signed by the row's seat re-signed by S, the same stroke the
 * retry writes. ⛔ The card is not touched.
 */

import process from 'node:process';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { PM_EXCLUSIVE_STATE_LABELS, readSignatureLine, stripSignatureLine } from './check-half-states.mjs';
import { resolveRoute } from './fleet-write/dispatch.mjs';
import { classifyHttp } from './label-write.mjs';
import { EXIT_NOT_STORED as POST_STAMPED_EXIT_NOT_STORED } from './post-stamped.mjs';
import { safeRecordText } from './round-open.write-ledger.mjs';
import { linesOf, readClosedAs, rulingRefQuote } from './close-cards.lean-close.mjs';
import { recordAuthorTrusted, recordTrustedAuthors } from './check-governed-queue-guard.mjs';
import { FLEET_BOT_LOGIN } from './check-handover.mjs';

/** The pending list's spellings (section: the pending list). */
export const PENDING_HEADING = '## close-cards pending';
export const PENDING_RESOLVED_HEADING = '## close-cards pending — resolved';
export const PENDING_ROW_KEY = 'Pending-close:';
export const PENDING_RESOLVED_KEY = 'Pending-resolved:';
/** A row pending longer than this is pushed to the maintainer with its skip reason (`triage-duties.md`). */
export const PENDING_ALERT_HOURS = 48;
const PENDING_TEXT_CHARS = 200;
/** Who may write a block the list reads: the relay's identity plus `GOVERNED_APPROVERS` — the guard's ONE assembly. */
export const PENDING_TRUSTED_AUTHORS = recordTrustedAuthors(FLEET_BOT_LOGIN);
/** The outcome a `--withdraw-pending` row leaves the list with. */
export const PENDING_WITHDRAWN = 'withdrawn';
const REPO_SLUG = /^[\w.-]+\/[\w.-]+$/u;
/** A run's own seat as `--seat` spells it: `LANE@ACCOUNT` (a lane may carry a colon, `repo:objectstack`). */
export const SEAT_KEY = /^[\w.:-]+@[\w.-]+$/u;

// `close-cards.mjs`'s own two one-liners, spelled again here: importing them would close a module cycle.
const labelNamesOf = (raw) => (Array.isArray(raw) ? raw : []).map((l) => (typeof l === 'string' ? l : l?.name)).filter(Boolean);
const loginsOf = (raw) => (Array.isArray(raw) ? raw : []).map((a) => (typeof a === 'string' ? a : a?.login)).filter(Boolean);

// ---------------------------------------------------------------------------
// The pending list — an approved close the skip matrix held is recorded on the
// seat post and re-driven every round, so it never waits on a person
// remembering it (header: the pending list).
// ---------------------------------------------------------------------------

/** The approving words a row carries: the comment's `Ruling-ref:` quotation, else its `Closed-as:` line. Pure. */
export function approvingWords(text) {
  return rulingRefQuote(text) ?? (readClosedAs(text).line || '(no line)');
}

/** The block a write appends to the seat post: rows recorded, or (`resolved`) rows that leave the list. Pure. */
export function renderPendingBlock({ signature, rows = [], resolved = false }) {
  const key = resolved ? PENDING_RESOLVED_KEY : PENDING_ROW_KEY;
  const lead = resolved
    ? `${rows.length} row(s) leave the list:`
    : `${rows.length} approved close(s) the skip matrix held; \`close-cards.mjs --retry-pending\` re-drives each with its stored comment:`;
  return [signature, '', resolved ? PENDING_RESOLVED_HEADING : PENDING_HEADING, '', lead, '', ...rows.map((r) => `${key} ${JSON.stringify(r)}`), ''].join('\n');
}

/** A signature's seat as the list binds it, `lane@account` lower-cased, or null. Pure. */
export const seatKeyOf = (sig) => (sig ? `${String(sig.lane).toLowerCase()}@${String(sig.account).toLowerCase()}` : null);

const decodeComment = (b64) => {
  try {
    return Buffer.from(String(b64 ?? ''), 'base64').toString('utf8');
  } catch {
    return '';
  }
};

/**
 * Why a record row is refused before any read or write, or null: the checks the plan path makes on its own
 * rows — a card number, `OWNER/NAME` (the plan's `--repo` check), a close reason (`reasons`, the door's
 * `CLOSE_REASONS`), and a mode that is `stateless` or a pm-state label (the `--expect-state` check). Pure.
 */
export function pendingRowRefusal(row, { reasons } = {}) {
  if (!Array.isArray(reasons) || reasons.length === 0) return 'no close-reason vocabulary was handed in, so no reason can be judged';
  if (!Number.isInteger(row?.issue) || row.issue <= 0) return `\`${String(row?.issue).slice(0, 40)}\` is not a card number`;
  if (typeof row.repo !== 'string' || !REPO_SLUG.test(row.repo)) return `repo \`${String(row.repo).slice(0, 80)}\` is not OWNER/NAME`;
  if (!reasons.includes(row.reason)) return `\`${String(row.reason).slice(0, 40)}\` is not a close reason (${reasons.join(', ')})`;
  if (row.mode !== 'stateless' && !PM_EXCLUSIVE_STATE_LABELS.includes(row.mode)) return `mode \`${String(row.mode).slice(0, 40)}\` is neither \`stateless\` nor a pm-state label`;
  return null;
}

/**
 * The list, read off the seat post's thread: every TRUSTED, SIGNED record
 * block's rows, minus each card a later resolved block of the SAME seat names
 * (header: only the seat's own signed blocks are read). A card recorded twice
 * keeps its newest row and its OLDEST time (`since`), so a re-run never resets
 * the 48h clock. Returns `{ rows, unreadable, ignored, refused }`: a row that
 * does not parse is `unreadable`, a block by another author or unsigned is
 * `ignored`, a row failing `pendingRowRefusal` or signed by another seat is
 * `refused` — each named, never dropped silently. `reasons` is required (the
 * door's `CLOSE_REASONS`). With `seat` (`LANE@ACCOUNT`, the run's own), a block
 * signed by another seat is `ignored` too. Pure.
 */
export function readPendingList(comments = [], { trusted = PENDING_TRUSTED_AUTHORS, reasons, seat: own = null } = {}) {
  const ownSeat = own ? String(own).toLowerCase() : null;
  const events = [];
  const unreadable = [];
  const ignored = [];
  const refused = [];
  for (const c of Array.isArray(comments) ? comments : []) {
    const body = String(c?.body ?? '');
    const sig = readSignatureLine(body);
    const head = (sig ? stripSignatureLine(body) : body).split(/\r?\n/u).find((l) => l.trim() !== '')?.trim();
    const kind = head === PENDING_HEADING ? 'record' : head === PENDING_RESOLVED_HEADING ? 'resolve' : null;
    if (!kind) continue;
    const id = c?.id ?? '(no id)';
    if (!recordAuthorTrusted(c, trusted)) {
      ignored.push({ id, kind, login: c?.user?.login ?? '(no author)', why: 'an author outside the relay and GOVERNED_APPROVERS' });
      continue;
    }
    if (!sig) {
      ignored.push({ id, kind, login: c.user.login, why: 'no seat signature on its first line' });
      continue;
    }
    const seat = seatKeyOf(sig);
    if (ownSeat && seat !== ownSeat) {
      ignored.push({ id, kind, login: c.user.login, why: `signed by seat \`${seat}\`, not this run's seat \`${ownSeat}\`` });
      continue;
    }
    const key = kind === 'record' ? PENDING_ROW_KEY : PENDING_RESOLVED_KEY;
    for (const line of linesOf(body)) {
      if (!line.startsWith(key)) continue;
      let row = null;
      try {
        row = JSON.parse(line.slice(key.length));
      } catch {
        row = null;
      }
      if (!Number.isInteger(row?.issue)) {
        unreadable.push(`comment ${id}: ${line.slice(0, 80)}`);
        continue;
      }
      const why =
        kind === 'record'
          ? (pendingRowRefusal(row, { reasons }) ?? (seatKeyOf(readSignatureLine(decodeComment(row.comment))) === seat ? null : `its stored comment is not signed by the block's seat \`${seat}\``))
          : typeof row.repo === 'string' && REPO_SLUG.test(row.repo)
            ? null
            : `repo \`${String(row.repo).slice(0, 80)}\` is not OWNER/NAME`;
      if (why) refused.push({ id, kind, issue: row.issue, why });
      else events.push({ kind, at: Date.parse(c?.created_at ?? '') || 0, id: c?.id ?? null, login: c.user.login, row, seat, signature: sig.line });
    }
  }
  const open = new Map();
  for (const e of events.sort((a, b) => a.at - b.at)) {
    const k = `${e.row.repo}#${e.row.issue}`;
    if (e.kind === 'resolve') {
      if (open.get(k)?.seat === e.seat) open.delete(k);
      else if (open.has(k)) ignored.push({ id: e.id, kind: 'resolve', login: e.login, why: `#${e.row.issue} was recorded by \`${open.get(k).seat}\`, not by this block's seat \`${e.seat}\`` });
    } else open.set(k, { ...e.row, seat: e.seat, signature: e.signature, recordId: e.id, recordedAt: e.at, since: open.get(k)?.since ?? e.at });
  }
  return { rows: [...open.values()], unreadable, ignored, refused };
}

/** `--pending-post` as `[OWNER/NAME#]N`: `{ repo, number }`, or null. Pure. */
export function parsePendingPost(text, repo) {
  const m = /^(?:([\w.-]+\/[\w.-]+)#)?#?([1-9][0-9]*)$/u.exec(String(text ?? '').trim());
  return m ? { repo: m[1] ?? repo, number: Number(m[2]) } : null;
}

/** The stored comment re-signed by THIS session: the seat's lane and account kept, the session replaced. Pure. */
export function resignComment(text, session) {
  const sig = readSignatureLine(text);
  if (!sig) return String(text ?? '');
  const lines = String(text).split(/\r?\n/u);
  const at = lines.findIndex((l) => l.trim() !== '');
  lines[at] = sig.line.replace(sig.session, session);
  return lines.join('\n');
}

const defaultTempFile = (name, text) => {
  const file = join(mkdtempSync(join(tmpdir(), 'close-cards-')), name);
  writeFileSync(file, text, 'utf8');
  return file;
};

export const postRef = (post) => `${post.repo}#${post.number}`;
const cardRef = (repo, issue, home) => `${repo === home ? '' : repo}#${issue}`;

/**
 * The pending list's door-bound half, built ONCE by `close-cards.mjs` with what it owns: `closeRows` (the
 * three-step closure), `postStampedChild`, `rest`, `readThread`, its exits, `RETRIAGE_LABEL` and `CLOSE_REASONS`.
 * Returns `{ cardFingerprint, pendingRow, runCloseCards, runRetryPending, runWithdrawPending }`, which that file
 * exports under those names.
 */
export function pendingFlow({ RETRIAGE_LABEL, CLOSE_REASONS, EXIT_OK, EXIT_USAGE, EXIT_PREREQUISITE, EXIT_HALF_WRITE, EXIT_PLATFORM_REFUSAL, closeRows, postStampedChild, rest, readThread }) {
  /** The list as this flow reads it: the door's close reasons, the guard's trusted authors. */
  const readList = (comments, seat) => readPendingList(comments, { reasons: CLOSE_REASONS, seat });

  /**
   * The card state a row was approved under: open or not, its assignees, its
   * pm-state labels, `pm:retriage`. A retry that reads another drops the row
   * with a note — the approval was given for the card as it was. Pure.
   */
  function cardFingerprint(card) {
    const assignees = [...new Set(loginsOf(card?.assignees).concat(card?.assignee?.login ? [card.assignee.login] : []))].sort();
    const labels = labelNamesOf(card?.labels);
    const states = labels.filter((l) => PM_EXCLUSIVE_STATE_LABELS.includes(l)).sort();
    return `${card?.state ?? 'unknown'} · assignees ${assignees.join(',') || 'none'} · state ${states.join(',') || 'none'}${labels.includes(RETRIAGE_LABEL) ? ` · ${RETRIAGE_LABEL}` : ''}`;
  }

  /** One held row as the list stores it; the comment rides base64, so no stamp token in it is rendered on the post. Pure. */
  function pendingRow({ repo, row, card, why, mode }) {
    return {
      issue: row.issue,
      repo,
      reason: row.reason,
      mode,
      state: cardFingerprint(card),
      skip: safeRecordText(why, PENDING_TEXT_CHARS),
      approved: safeRecordText(approvingWords(row.text), PENDING_TEXT_CHARS),
      comment: Buffer.from(String(row.text ?? ''), 'utf8').toString('base64'),
    };
  }

  /** The exit a refused pending write takes when the run itself had none to report. */
  const pendingWriteExit = (exit) => (exit === EXIT_PREREQUISITE ? EXIT_PREREQUISITE : exit === POST_STAMPED_EXIT_NOT_STORED ? EXIT_HALF_WRITE : EXIT_PLATFORM_REFUSAL);

  /**
   * The three-step closure (`closeRows`), then the pending list: every row the
   * skip matrix held on an OPEN card is appended to `options.pendingPost` as ONE
   * block, through post-stamped, signed with the rows' own seat signature. A
   * card that was not open owes nothing and is not recorded. ⛔ A kept-class
   * skip is no approval and is not recorded (header). A row whose comment is not
   * signed by the block's seat is not recorded either — the reader would refuse
   * it. A dry run records nothing; a run with no pending post says the held rows
   * are on no list. A write that does not land is said, and the exit is not 0.
   */
  async function runCloseCards(options, deps = {}) {
    const res = await closeRows(options, deps);
    const open = options.recordPending === false ? [] : res.skips.filter((sk) => sk.row && sk.card?.state === 'open');
    const kept = open.filter((sk) => Array.isArray(sk.kept) && sk.kept.length > 0);
    let held = open.filter((sk) => !kept.includes(sk));
    if (open.length === 0) return res;
    const emit = deps.log ?? ((line) => console.log(line));
    const say = (line) => {
      res.lines.push(line);
      emit(line);
    };
    if (kept.length > 0) say(`close-cards pending: ${kept.map((sk) => `#${sk.issue}`).join(', ')} NOT recorded — a kept-class skip is no approval: the card closes \`not_planned\` only on the maintainer's quoted word.`);
    if (held.length === 0) return res;
    const post = options.pendingPost ?? null;
    let names = held.map((sk) => `#${sk.issue}`).join(', ');
    if (options.dryRun) {
      say(`close-cards pending: ${held.length} held row(s) (${names}) WOULD be recorded${post ? ` on ${postRef(post)}` : ''} — ⛔ nothing written`);
      return res;
    }
    if (!post) {
      say(`close-cards pending: ${held.length} held row(s) (${names}) NOT recorded — no --pending-post named. The triage seat names its seat post, so an approved close it skips is retried, never forgotten.`);
      return res;
    }
    const signature = held.map((sk) => readSignatureLine(sk.row.text)?.line).find(Boolean) ?? null;
    if (!signature) {
      say(`close-cards: PENDING NOT RECORDED on ${postRef(post)} — no held row's comment opens with a seat signature to sign the block with. ⛔ ${names} are on no list.`);
      return { ...res, exit: res.exit || EXIT_USAGE, pendingRecorded: false };
    }
    const seat = seatKeyOf(readSignatureLine(signature));
    const foreign = held.filter((sk) => seatKeyOf(readSignatureLine(sk.row.text)) !== seat);
    if (foreign.length > 0) {
      say(`close-cards pending: ${foreign.map((sk) => `#${sk.issue}`).join(', ')} NOT recorded — its comment is not signed by the block's seat \`${seat}\`, and the list refuses such a row. ⛔ On no list.`);
      held = held.filter((sk) => !foreign.includes(sk));
      names = held.map((sk) => `#${sk.issue}`).join(', ');
    }
    const mode = options.stateless === true ? 'stateless' : options.expectState;
    const rows = held.map((sk) => pendingRow({ repo: options.repo, row: sk.row, card: sk.card, why: sk.why, mode }));
    const text = renderPendingBlock({ signature, rows });
    const file = (deps.tempFile ?? defaultTempFile)(`pending-${post.number}.md`, text);
    const posted = await (deps.postComment ?? postStampedChild)({ repo: post.repo, issue: post.number, file, text, transport: res.transport ?? 'direct', pending: true });
    if (posted.exit !== 0) {
      say(`close-cards: PENDING NOT RECORDED on ${postRef(post)} — post-stamped exit ${posted.exit}${posted.detail ? ` — ${posted.detail}` : ''}. ⛔ ${names} are on no list: re-run the plan once the writer answers.`);
      return { ...res, exit: res.exit || pendingWriteExit(posted.exit), pendingRecorded: false };
    }
    say(`close-cards pending: ${rows.length} held row(s) recorded on ${postRef(post)} (comment ${posted.id ?? '(no id returned)'}) — ${names}; \`--retry-pending\` re-drives them.`);
    return { ...res, pendingRecorded: true, pendingComment: posted.id ?? null };
  }

  /** What a list read says before any row is acted on: each ignored block, refused row and broken row, named. */
  function sayListReading(list, say) {
    for (const u of list.unreadable) say(`  ⚠️ a pending row that does not parse — ${u}`);
    for (const g of list.ignored) say(`  ℹ️ IGNORED ${g.kind} block, comment ${g.id} by ${g.login} — ${g.why}; ⛔ not read, it neither adds nor removes a row`);
    for (const r of list.refused) say(`  ⛔ REFUSED pending row #${r.issue} in comment ${r.id} — ${r.why}; never closed, it is on no list`);
  }

  /**
   * The rows that leave, appended as one resolved block PER SEAT (on a seat post, one): each block signed by its
   * seat's recorded signature re-signed by `session`, so the reader lets it remove that seat's rows. Returns the
   * exit a refused write takes, or null.
   */
  async function writeResolved({ resolved, post, session, dryRun, transport, tempFile, say, deps }) {
    if (resolved.length === 0) return null;
    if (dryRun) {
      say(`close-cards pending: ${resolved.length} row(s) WOULD be resolved — ⛔ nothing written`);
      return null;
    }
    const bySeat = new Map();
    for (const r of resolved) bySeat.set(r.seat, [...(bySeat.get(r.seat) ?? []), r]);
    let exit = null;
    for (const [seat, rows] of bySeat) {
      const signature = resignComment(rows[0].signature, session);
      const text = renderPendingBlock({ signature, rows: rows.map((r) => ({ issue: r.issue, repo: r.repo, outcome: r.outcome, note: r.note })), resolved: true });
      const posted = await (deps.postComment ?? postStampedChild)({ repo: post.repo, issue: post.number, file: tempFile(`resolved-${post.number}.md`, text), text, transport: transport ?? 'direct', pending: true });
      if (posted.exit !== 0) {
        say(`close-cards: RESOLUTIONS NOT RECORDED on ${postRef(post)} for \`${seat}\` — post-stamped exit ${posted.exit}${posted.detail ? ` — ${posted.detail}` : ''}. The cards are as the board shows; their rows still read as pending.`);
        exit ??= pendingWriteExit(posted.exit);
      } else say(`close-cards pending: ${rows.length} row(s) resolved on ${postRef(post)} (comment ${posted.id ?? '(no id returned)'}).`);
    }
    return exit;
  }

  /** The route and the list, read once for `--retry-pending` and `--withdraw-pending`; `{ exit }` when either is not read. */
  async function readListOnce({ post, seat, call, deps, say }) {
    if (!SEAT_KEY.test(String(seat ?? ''))) {
      say(`close-cards: USAGE — the pending list is read for ONE seat, named \`LANE@ACCOUNT\` (got \`${String(seat ?? '').slice(0, 80)}\`). ⛔ Nothing was read and nothing was written.`);
      return { exit: EXIT_USAGE };
    }
    const route = deps.route ?? (await resolveRoute(process.env));
    if (route.error) {
      say(`close-cards: PREREQUISITE NOT MET — ${route.error}. ⛔ Nothing was read and nothing was written.`);
      return { exit: EXIT_PREREQUISITE };
    }
    const thread = await readThread(call, `/repos/${post.repo}/issues/${post.number}`);
    if (!thread.ok) {
      say(`close-cards: PREREQUISITE NOT MET — the pending list on ${postRef(post)} could not be read (${thread.reason === 'not-exhausted' ? 'still full pages at the cap' : `HTTP ${thread.res?.status}`}). ⛔ Nothing was written.`);
      return { exit: thread.verdict === 'refusal' ? EXIT_PLATFORM_REFUSAL : EXIT_PREREQUISITE };
    }
    const list = readList(thread.events, seat);
    sayListReading(list, say);
    return { route, list };
  }

  /**
   * `--retry-pending`: read the list off the seat post (trusted, signed blocks
   * only — header) and, per row, re-read the card live. Closed by any door → the
   * row leaves (`closed`). A state other than the one approved → the row leaves
   * (`dropped`) with a note, ⛔ never closed. Otherwise the row's stored comment,
   * re-signed by `session`, is driven through the normal run — the open-PR skip
   * ON, ⛔ no `--no-skip-pr-referenced` — and a row still held stays. The rows
   * that leave are appended as ONE resolved block. Prints `Pending: N · over 48h: M`.
   */
  async function runRetryPending(options, deps = {}) {
    const call = deps.call ?? rest;
    const emit = deps.log ?? ((line) => console.log(line));
    const now = deps.now ?? (() => Date.now());
    const tempFile = deps.tempFile ?? defaultTempFile;
    const lines = [];
    const say = (line) => {
      lines.push(line);
      emit(line);
    };
    const { post, seat, session, dryRun = false } = options;
    const done = (exit, extra = {}) => ({ exit, lines, ...extra });
    say(`close-cards --retry-pending: ${dryRun ? 'DRY RUN — nothing will be written. ' : ''}the pending list on ${postRef(post)} · the open-PR skip stays ON · ⛔ no row is closed around a skip.`);
    const read = await readListOnce({ post, seat, call, deps, say });
    if (read.exit !== undefined) return done(read.exit);
    const { route, list } = read;
    const resolved = [];
    const remaining = [];
    let stop = null;
    for (let i = 0; i < list.rows.length; i++) {
      const row = list.rows[i];
      if (stop !== null) {
        remaining.push(row);
        continue;
      }
      const repo = row.repo;
      const ref = cardRef(repo, row.issue, post.repo);
      const leave = (outcome, note) => {
        resolved.push({ issue: row.issue, repo, outcome, note: safeRecordText(note, PENDING_TEXT_CHARS), seat: row.seat, signature: row.signature });
        say(`${ref} ${outcome.toUpperCase()} — ${note}; the row leaves the list`);
      };
      const cardRead = await call(`/repos/${repo}/issues/${row.issue}`, {});
      const verdict = classifyHttp({ status: cardRead.status, op: 'card-read', rateRemaining: cardRead.rateRemaining });
      if (verdict !== 'ok') {
        say(`${ref} COULD NOT READ — HTTP ${cardRead.status}. ⛔ Stopping: this row and the ones after it stay, NOT MEASURED.`);
        stop = verdict === 'refusal' ? EXIT_PLATFORM_REFUSAL : EXIT_PREREQUISITE;
        remaining.push(row);
        continue;
      }
      const card = cardRead.json ?? {};
      if (card.state !== 'open') {
        leave('closed', `closed by another act (${card.state}${card.state_reason ? `/${card.state_reason}` : ''})`);
        continue;
      }
      const state = cardFingerprint(card);
      if (state !== row.state) {
        leave('dropped', `the card changed state: approved as \`${row.state}\`, now \`${state}\` — not closed, the approval does not carry over`);
        continue;
      }
      const text = resignComment(decodeComment(row.comment), session);
      if (!text.trim()) {
        say(`${ref} the stored comment is empty — the row stays; record it again from its plan.`);
        remaining.push(row);
        continue;
      }
      const file = dryRun ? `(pending row ${ref})` : tempFile(`${row.issue}.md`, text);
      const res = await runCloseCards(
        {
          repo,
          rows: [{ issue: row.issue, reason: row.reason, commentFile: file, text }],
          expectState: row.mode === 'stateless' ? null : row.mode,
          stateless: row.mode === 'stateless',
          skipPrReferenced: true,
          dryRun,
          recordPending: false,
        },
        { ...deps, route, log: (line) => say(`    ${line}`) },
      );
      if (res.exit !== EXIT_OK) {
        say(`${ref} the re-drive stopped (exit ${res.exit}). ⛔ Stopping: this row and the ones after it stay.`);
        stop = res.exit;
        remaining.push(row);
        continue;
      }
      const keptNow = res.skips[0]?.kept;
      if (res.closed.length > 0) leave('closed', `closed \`${row.reason}\` by --retry-pending, comment ${res.closed[0].comment ?? '(no id)'}`);
      else if (Array.isArray(keptNow) && keptNow.length > 0) leave('dropped', `the card is in a kept class (${keptNow.join(', ')}) — not closed: it closes \`not_planned\` only on the maintainer's quoted word`);
      else remaining.push({ ...row, held: res.skips[0]?.why ?? (dryRun ? 'would close on a live retry' : row.skip) });
    }
    const writeExit = await writeResolved({ resolved, post, session, dryRun, transport: route.transport, tempFile, say, deps });
    const hours = (r) => (now() - r.since) / 3_600_000;
    const over = remaining.filter((r) => hours(r) > PENDING_ALERT_HOURS);
    for (const r of remaining) say(`  pending ${cardRef(r.repo, r.issue, post.repo)} · ${hours(r).toFixed(1)}h · held: ${safeRecordText(r.held ?? r.skip, PENDING_TEXT_CHARS)} · approved: ${r.approved}`);
    const refusedNote = list.refused.length ? ` · refused: ${list.refused.length} (${list.refused.map((r) => `#${r.issue}`).join(', ')})` : '';
    say(`Pending: ${remaining.length} · over ${PENDING_ALERT_HOURS}h: ${over.length}${over.length ? ` (${over.map((r) => cardRef(r.repo, r.issue, post.repo)).join(', ')}) — push each to the maintainer with its skip reason` : ''}${refusedNote}`);
    return done(stop ?? writeExit ?? EXIT_OK, { resolved, remaining, over, ignored: list.ignored, refused: list.refused });
  }

  /**
   * `--withdraw-pending`: drop each named row whose approval was withdrawn. Every named card must be on the
   * list — one that is not refuses the call before any write (a typo never half-acts). Each leaves as
   * `withdrawn` in a resolved block signed by its seat, re-signed by `session`. ⛔ No card is read or touched.
   */
  async function runWithdrawPending(options, deps = {}) {
    const call = deps.call ?? rest;
    const emit = deps.log ?? ((line) => console.log(line));
    const tempFile = deps.tempFile ?? defaultTempFile;
    const lines = [];
    const say = (line) => {
      lines.push(line);
      emit(line);
    };
    const { post, seat, session, withdraw = [], dryRun = false } = options;
    const done = (exit, extra = {}) => ({ exit, lines, ...extra });
    say(`close-cards --withdraw-pending: ${dryRun ? 'DRY RUN — nothing will be written. ' : ''}the pending list on ${postRef(post)} · ⛔ no card is touched, only its row leaves.`);
    const read = await readListOnce({ post, seat, call, deps, say });
    if (read.exit !== undefined) return done(read.exit);
    const found = withdraw.map((w) => ({ w, row: read.list.rows.find((r) => r.repo === w.repo && r.issue === w.number) ?? null }));
    const missing = found.filter((f) => f.row === null);
    if (missing.length > 0) {
      say(`close-cards: WITHDRAW REFUSED — ${missing.map((f) => cardRef(f.w.repo, f.w.number, post.repo)).join(', ')} not on the pending list of ${postRef(post)}. ⛔ Nothing was written.`);
      return done(EXIT_USAGE);
    }
    const resolved = found.map(({ row }) => {
      say(`${cardRef(row.repo, row.issue, post.repo)} WITHDRAWN — the approval was withdrawn; the row leaves the list, the card is untouched`);
      return { issue: row.issue, repo: row.repo, outcome: PENDING_WITHDRAWN, note: safeRecordText(`approval withdrawn, by ${session}`, PENDING_TEXT_CHARS), seat: row.seat, signature: row.signature };
    });
    const writeExit = await writeResolved({ resolved, post, session, dryRun, transport: read.route.transport, tempFile, say, deps });
    return done(writeExit ?? EXIT_OK, { resolved });
  }

  return { cardFingerprint, pendingRow, runCloseCards, runRetryPending, runWithdrawPending };
}
