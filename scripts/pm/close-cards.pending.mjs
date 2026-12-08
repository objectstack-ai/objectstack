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

/** The pending list's spellings (section: the pending list). */
export const PENDING_HEADING = '## close-cards pending';
export const PENDING_RESOLVED_HEADING = '## close-cards pending — resolved';
export const PENDING_ROW_KEY = 'Pending-close:';
export const PENDING_RESOLVED_KEY = 'Pending-resolved:';
/** A row pending longer than this is pushed to the maintainer with its skip reason (`triage-duties.md`). */
export const PENDING_ALERT_HOURS = 48;
const PENDING_TEXT_CHARS = 200;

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

/**
 * The list, read off the seat post's thread: every record block's rows, minus
 * each card a later resolved block names. A card recorded twice keeps its
 * newest row and its OLDEST time (`since`), so a re-run never resets the 48h
 * clock. A row that does not parse is named, never dropped silently. Pure.
 */
export function readPendingList(comments = []) {
  const events = [];
  const unreadable = [];
  for (const c of Array.isArray(comments) ? comments : []) {
    const body = String(c?.body ?? '');
    const head = (readSignatureLine(body) ? stripSignatureLine(body) : body).split(/\r?\n/u).find((l) => l.trim() !== '')?.trim();
    const kind = head === PENDING_HEADING ? 'record' : head === PENDING_RESOLVED_HEADING ? 'resolve' : null;
    if (!kind) continue;
    const key = kind === 'record' ? PENDING_ROW_KEY : PENDING_RESOLVED_KEY;
    for (const line of linesOf(body)) {
      if (!line.startsWith(key)) continue;
      let row = null;
      try {
        row = JSON.parse(line.slice(key.length));
      } catch {
        row = null;
      }
      if (!Number.isInteger(row?.issue)) unreadable.push(`comment ${c?.id ?? '(no id)'}: ${line.slice(0, 80)}`);
      else events.push({ kind, at: Date.parse(c?.created_at ?? '') || 0, id: c?.id ?? null, row });
    }
  }
  const open = new Map();
  for (const e of events.sort((a, b) => a.at - b.at)) {
    const k = `${e.row.repo ?? ''}#${e.row.issue}`;
    if (e.kind === 'resolve') open.delete(k);
    else open.set(k, { ...e.row, recordId: e.id, recordedAt: e.at, since: open.get(k)?.since ?? e.at });
  }
  return { rows: [...open.values()], unreadable };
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
 * three-step closure), `postStampedChild`, `rest`, `readThread`, its exits and `RETRIAGE_LABEL`. Returns
 * `{ cardFingerprint, pendingRow, runCloseCards, runRetryPending }`, which that file exports under those names.
 */
export function pendingFlow({ RETRIAGE_LABEL, EXIT_OK, EXIT_USAGE, EXIT_PREREQUISITE, EXIT_HALF_WRITE, EXIT_PLATFORM_REFUSAL, closeRows, postStampedChild, rest, readThread }) {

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
   * card that was not open owes nothing and is not recorded. A dry run records
   * nothing; a run with no pending post says the held rows are on no list. A
   * write that does not land is said, and the run's exit is no longer 0.
   */
  async function runCloseCards(options, deps = {}) {
    const res = await closeRows(options, deps);
    const held = res.skips.filter((sk) => sk.row && sk.card?.state === 'open');
    if (held.length === 0 || options.recordPending === false) return res;
    const emit = deps.log ?? ((line) => console.log(line));
    const say = (line) => {
      res.lines.push(line);
      emit(line);
    };
    const post = options.pendingPost ?? null;
    const names = held.map((sk) => `#${sk.issue}`).join(', ');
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

  /**
   * `--retry-pending`: read the list off the seat post and, per row, re-read
   * the card live. Closed by any door → the row leaves (`closed`). A state other
   * than the one approved → the row leaves (`dropped`) with a note, ⛔ never
   * closed. Otherwise the row's stored comment, re-signed by `session`, is
   * driven through the normal run — the open-PR skip ON, ⛔ no
   * `--no-skip-pr-referenced` — and a row still held stays. The rows that leave
   * are appended as ONE resolved block. Prints `Pending: N · over 48h: M`.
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
    const { post, session, dryRun = false } = options;
    const done = (exit, extra = {}) => ({ exit, lines, ...extra });
    say(`close-cards --retry-pending: ${dryRun ? 'DRY RUN — nothing will be written. ' : ''}the pending list on ${postRef(post)} · the open-PR skip stays ON · ⛔ no row is closed around a skip.`);
    const route = deps.route ?? (await resolveRoute(process.env));
    if (route.error) {
      say(`close-cards: PREREQUISITE NOT MET — ${route.error}. ⛔ Nothing was read and nothing was written.`);
      return done(EXIT_PREREQUISITE);
    }
    const thread = await readThread(call, `/repos/${post.repo}/issues/${post.number}`);
    if (!thread.ok) {
      say(`close-cards: PREREQUISITE NOT MET — the pending list on ${postRef(post)} could not be read (${thread.reason === 'not-exhausted' ? 'still full pages at the cap' : `HTTP ${thread.res?.status}`}). ⛔ Nothing was written.`);
      return done(thread.verdict === 'refusal' ? EXIT_PLATFORM_REFUSAL : EXIT_PREREQUISITE);
    }
    const list = readPendingList(thread.events);
    for (const u of list.unreadable) say(`  ⚠️ a pending row that does not parse — ${u}`);
    const resolved = [];
    const remaining = [];
    let signature = null;
    let stop = null;
    for (let i = 0; i < list.rows.length; i++) {
      const row = list.rows[i];
      if (stop !== null) {
        remaining.push(row);
        continue;
      }
      const repo = row.repo ?? post.repo;
      const ref = cardRef(repo, row.issue, post.repo);
      const leave = (outcome, note) => {
        resolved.push({ issue: row.issue, repo, outcome, note: safeRecordText(note, PENDING_TEXT_CHARS) });
        say(`${ref} ${outcome.toUpperCase()} — ${note}; the row leaves the list`);
      };
      const read = await call(`/repos/${repo}/issues/${row.issue}`, {});
      const verdict = classifyHttp({ status: read.status, op: 'card-read', rateRemaining: read.rateRemaining });
      if (verdict !== 'ok') {
        say(`${ref} COULD NOT READ — HTTP ${read.status}. ⛔ Stopping: this row and the ones after it stay, NOT MEASURED.`);
        stop = verdict === 'refusal' ? EXIT_PLATFORM_REFUSAL : EXIT_PREREQUISITE;
        remaining.push(row);
        continue;
      }
      const card = read.json ?? {};
      if (card.state !== 'open') {
        leave('closed', `closed by another act (${card.state}${card.state_reason ? `/${card.state_reason}` : ''})`);
        continue;
      }
      const state = cardFingerprint(card);
      if (state !== row.state) {
        leave('dropped', `the card changed state: approved as \`${row.state}\`, now \`${state}\` — not closed, the approval does not carry over`);
        continue;
      }
      const text = resignComment(Buffer.from(String(row.comment ?? ''), 'base64').toString('utf8'), session);
      if (!text.trim()) {
        say(`${ref} the stored comment is empty — the row stays; record it again from its plan.`);
        remaining.push(row);
        continue;
      }
      signature ??= readSignatureLine(text)?.line ?? null;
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
      if (res.closed.length > 0) leave('closed', `closed \`${row.reason}\` by --retry-pending, comment ${res.closed[0].comment ?? '(no id)'}`);
      else remaining.push({ ...row, held: res.skips[0]?.why ?? (dryRun ? 'would close on a live retry' : row.skip) });
    }
    let writeExit = null;
    if (resolved.length > 0 && !dryRun) {
      if (!signature) {
        say(`close-cards: RESOLUTIONS NOT RECORDED on ${postRef(post)} — no stored comment opens with a seat signature. ⛔ The rows above still read as pending.`);
        writeExit = EXIT_USAGE;
      } else {
        const text = renderPendingBlock({ signature, rows: resolved, resolved: true });
        const posted = await (deps.postComment ?? postStampedChild)({ repo: post.repo, issue: post.number, file: tempFile(`resolved-${post.number}.md`, text), text, transport: route.transport ?? 'direct', pending: true });
        if (posted.exit !== 0) {
          say(`close-cards: RESOLUTIONS NOT RECORDED on ${postRef(post)} — post-stamped exit ${posted.exit}${posted.detail ? ` — ${posted.detail}` : ''}. The cards above are as the board shows; their rows still read as pending.`);
          writeExit = pendingWriteExit(posted.exit);
        } else say(`close-cards pending: ${resolved.length} row(s) resolved on ${postRef(post)} (comment ${posted.id ?? '(no id returned)'}).`);
      }
    } else if (resolved.length > 0) say(`close-cards pending: ${resolved.length} row(s) WOULD be resolved — ⛔ nothing written`);
    const hours = (r) => (now() - r.since) / 3_600_000;
    const over = remaining.filter((r) => hours(r) > PENDING_ALERT_HOURS);
    for (const r of remaining) say(`  pending ${cardRef(r.repo ?? post.repo, r.issue, post.repo)} · ${hours(r).toFixed(1)}h · held: ${safeRecordText(r.held ?? r.skip, PENDING_TEXT_CHARS)} · approved: ${r.approved}`);
    say(`Pending: ${remaining.length} · over ${PENDING_ALERT_HOURS}h: ${over.length}${over.length ? ` (${over.map((r) => cardRef(r.repo ?? post.repo, r.issue, post.repo)).join(', ')}) — push each to the maintainer with its skip reason` : ''}`);
    return done(stop ?? writeExit ?? EXIT_OK, { resolved, remaining, over });
  }

  return { cardFingerprint, pendingRow, runCloseCards, runRetryPending };
}
