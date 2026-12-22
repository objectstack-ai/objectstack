#!/usr/bin/env node
// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * check-pr-ruling-ref — an ask to the maintainer holds what depends on it until the ruling is on record.
 *
 *   node scripts/pm/check-pr-ruling-ref.mjs                       # CI: the pull request(s) of this event
 *   node scripts/pm/check-pr-ruling-ref.mjs --pr=N [--repo=OWNER/NAME]
 *   node scripts/pm/check-pr-ruling-ref.mjs --round --since=ISO [--repo=OWNER/NAME]   # the round's line
 *   node scripts/pm/check-pr-ruling-ref.mjs --self-test          # offline, no network at all
 *
 * ## Why this file exists
 *
 * A question to the maintainer written outside the decision box held nothing. The measured case: a topic's body
 * said 「请维护者在评审时确认」 and its pull request's 维护者速读 said 「要你做什么:请确认一点」; neither carried
 * `needs-user-decision`, the execution card was touched into `pm:dispatched`, and the pull request merged about six
 * hours before any ruling was written down. The maintainer had answered; nothing on GitHub said so.
 *
 * So the ask is read by a program, at the three doors it passed through, from ONE phrase roster in this file:
 *
 *   first touch   `first-touch-sweep.mjs` lists every open card or topic whose body asks while the card is outside
 *                 the decision box and carries no ruling record, and every open pull request whose 速读 asks with
 *                 no `Ruling-ref:` line (`sweepAsks`).
 *   dispatch      `label-write.mjs` refuses to put `pm:dispatched` on a card whose own body, or whose parent
 *                 topic, carries an ask nobody has answered on record (`dispatchAskHold`); `pm:blocked` with a
 *                 `Blocked-by:` line is the legal route.
 *   merge         this file's own check, one step of `.github/workflows/lint.yml`: a pull request that is HELD
 *                 fails until its body carries a `Ruling-ref:` line (`pullHoldVerdict`).
 *   round         `--round` prints the triage round's 「decisions without a record」 line (`roundMisses`).
 *
 * ## The phrase roster is CLOSED
 *
 * `ASK_PHRASES` is the whole list; each row has a self-test case that fires it and one that does not. A new
 * spelling is a new row with its two cases, ⛔ never a looser pattern. Two readings, because a pull request body
 * is mostly prose about code:
 *
 *   a card or topic body   every row is asked of the whole body;
 *   a pull request body    only the 速读's 「要你做什么」 line is asked (`briefAsk`).
 *
 * A MENTION is not an ask. Before any row is asked, fenced code, `>` quotes, code spans and text inside 「…」,
 * 『…』, “…” or "…" are blanked (`stripMentions`), and a verb followed by 的 (「请你拍板的问题」) or preceded by it
 * (「对照你的裁决」) names a kind of thing and asks nothing. So a card that quotes another card's ask, or a rule
 * that describes one, is silent; a sentence a reader takes for an ask and is not one is put in quotation marks.
 *
 * ⛔ An approval is not an ask. 「需要你批准后合并」, 「请审阅后合入」 and 「确认这是破坏性收紧,并在合并前给出同意」
 * request the landing act a governed pull request already waits for, and the queue guard holds that pull on the
 * approval itself. No row reads 批准, 合并, 合入, 审阅 or a bare line-opening 确认.
 *
 * ## What HOLDS a pull request, and what clears it
 *
 *   ask     its 速读's 「要你做什么」 line asks the maintainer to confirm, choose or rule; or
 *   box     a card its body closes (`Fixes` / `Closes` / `Resolves #N`) or is `Part of #N`, or that card's parent
 *           (`parent_issue_url`), is an OPEN issue carrying `needs-user-decision`.
 *
 * A held pull request passes only with ONE bare `Ruling-ref:` line in its body — read by the reader the
 * `Rule-change: ruled` split already uses (`readOneBareLine`, `check-governed-merges.mjs`), imported, never
 * re-spelled — that quotes the maintainer's words (in 「…」 or “…”), says when (a `YYYY-MM-DD` date) and says where
 * (something besides the quotation and the date). A pull request held by neither passes with no line at all.
 *
 * The body is read LIVE (`GET /pulls/{n}`), never from the event payload: a `Ruling-ref:` line added after the
 * run started is seen by re-running the job, with no new commit. Cards of another repository are not read (the
 * job's token cannot see them) and hold nothing here; the line says so.
 *
 * Every live read retries a 5xx answer or a dropped connection (status 0) after `RETRY_WAITS_MS` — about 2 s,
 * 5 s and 10 s, so at most four attempts and about 17 s of waiting, well inside the job's budget — because one
 * transient 503 in the merge queue ejects a governed pull request that only the maintainer can re-queue. The
 * last answer is the one judged: a read that never answers is still exit 3. A 4xx, and a 200 that reads wrong,
 * are final on the first attempt; the retry changes when the check decides, ⛔ never what it accepts.
 *
 * ## Which pull requests an event names
 *
 *   pull_request   the one the payload names.
 *   merge_group    every pull request the group lands: the number each first-parent commit subject between
 *                  `base_sha` and `head_sha` names (`pullNumberFromSubject`), plus the one the head ref names
 *                  (`pullNumberFromQueueRef`). The step is ⛔ never skipped there: the queue build is the last
 *                  reading before `main`. ⛔ A group read in part is never a pass: when the commits cannot be
 *                  listed (`git log` does not answer, or the payload carries no `base_sha` and `head_sha`) the
 *                  head ref is NOT a fallback, because in a group of several it names only the last pull
 *                  request; and a group that names no pull request at all was not read. Both are exit 3 with
 *                  no request made.
 *   anything else  (push, schedule, a local run with no `--pr`): no pull request, zero requests, exit 0.
 *
 * ## A ruling record, and whose it is
 *
 * "Answered on record" is `check-half-states.mjs`'s reading, called and never re-spelled: a body `Ruled:` line
 * opening with a comment id, or a comment whose first content line is a `Ruling` shape or a `Ruling-ref:` citing
 * a comment id (`governingCardRuling`; inside the box `rulingInBox`, so a card that re-entered with a new question
 * is open again). Comments are read only from the authors the record leg trusts (`recordTrustedAuthors`: the
 * relay's identity and `GOVERNED_APPROVERS`), because anyone may comment on a public board. A thread that cannot
 * be read shows no record: ⛔ never read as answered.
 *
 * The shapes are the charter's (`lanes/director.md`: the ruling comment opens `Ruling: …`, the body gains
 * `Ruled: COMMENT_ID …`). Measured on the live board, 2026-12-08: the ten cards that left the box in 24 hours each
 * carried a ruling comment, and all ten opened another way (`Ruled: A — …`, `Ruling · STAMP`, `Maintainer
 * ruling …`). The shared reader now reads those seat shapes too (`RULING_COMMENT_SHAPES` in
 * `check-half-states.mjs`), and this file takes them from it. ⛔ No second recogniser is added here: one that
 * disagreed with the shared list would disagree with every other reader of the same card. The round line lists a
 * card whose ruling opens in no listed shape and prints `ROUND_RECORD_SHAPE`, the shape to re-post in.
 *
 * ## Exit codes — capture them BEFORE any pipe
 *
 *   0  nothing is held, or every held pull request carries its `Ruling-ref:` line; `--round`: the read is whole
 *      (the line says zero or the list)
 *   1  a held pull request has no readable `Ruling-ref:` line
 *   2  usage
 *   3  PREREQUISITE NOT MET — a read refused or unanswered, or a merge group whose pull requests could not all be
 *      named. ⛔ Never a pass: nothing was judged.
 *   4  `--round` only: the window was not read whole (a page ceiling) — the line is INCOMPLETE, never zero
 *
 * ## Self-test
 *
 * `--self-test` drives every phrase row, the hold, the `Ruling-ref:` reading, the dispatch hold, the sweep row,
 * the round line and the measured case replayed as fixtures, with the floor and the handshake AGENTS.md
 * § "Writing a `--self-test`" requires (copied, never imported).
 */

import { execFileSync, spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import process from 'node:process';
import { fileURLToPath } from 'node:url';

import { isEntrypoint } from '../invoked-as.mjs';
import { RULING_REF_KEY, pullNumberFromSubject, readOneBareLine, rulingRefReading } from './check-governed-merges.mjs';
import { pullNumberFromQueueRef, recordAuthorTrusted, recordTrustedAuthors } from './check-governed-queue-guard.mjs';
import {
  DECISION_INBOX_LABEL,
  EXIT_PREREQUISITE_NOT_MET,
  PROXY_FLAG,
  closingKeywordTargets,
  governingCardRuling,
  partOfTargets,
  proxyRearmPlan,
  readSignatureLine,
  resolveSweepRepo,
  rulingInBox,
} from './check-half-states.mjs';
import { RELAY_COMMENT_AUTHOR } from './fleet-write/ops.mjs';

const SELF_PATH = fileURLToPath(import.meta.url);
const REPO_ROOT = new URL('../../', import.meta.url);
const API = 'https://api.github.com';
const PROXY_REARM_GUARD = 'OS_PR_RULING_REF_PROXY_REARMED';

export const EXIT_OK = 0;
export const EXIT_HELD = 1;
export const EXIT_USAGE = 2;
export const EXIT_PREREQUISITE = EXIT_PREREQUISITE_NOT_MET;
export const EXIT_INCOMPLETE = 4;

/** Where the rule this file enforces is written, and the phrases it is built from (the self-test pins each). */
export const ASK_RULE_PATH = '.claude/skills/pm-dispatch/references/triage-duties.md';
export const ASK_RULE_PHRASES = Object.freeze([
  '其卡无 `needs-user-decision`',
  '其下每张执行卡同笔 `pm:blocked`+`Blocked-by: #决策卡`',
  '已 assign 或已认领亦然',
  '「无记录的决策」行(零或清单)',
]);
export const RECORD_RULE_PATH = '.claude/skills/pm-dispatch/references/decision-analysis.md';
export const RECORD_RULE_PHRASE = '听到维护者答复的席位同轮把裁决记录贴到决策卡';
export const DEV_RULE_PATH = '.claude/agents/os-dev.md';
export const DEV_RULE_PHRASE = '同轮把原话、出处、时间贴到决策卡';

export const DISPATCHED_LABEL = 'pm:dispatched';
export const BLOCKED_LABEL = 'pm:blocked';
export const PAGE_SIZE = 100;
/** A card's thread is walked at most this many pages; more is an unread thread, which shows no record. */
export const THREAD_PAGE_CAP = 10;
/** A pull request's body may name at most this many cards before the read is refused as unbounded. */
export const LINKED_CARD_CAP = 40;
/**
 * `--round` walks at most this many pages of each listing; a full last page is INCOMPLETE. Measured on the live
 * board, 2026-12-08: 1,000 issue events reach back between three and eight hours, so ten pages could not cover the
 * gap between two patrols; fifty reach about a day.
 */
export const ROUND_PAGE_CAP = 50;

// ---------------------------------------------------------------------------
// The phrase roster — pure
// ---------------------------------------------------------------------------

const lower = (s) => String(s).toLowerCase();
const labelsOf = (card) => (Array.isArray(card?.labels) ? card.labels : []).map((l) => (typeof l === 'string' ? l : l?.name)).filter(Boolean).map(lower);

/** Whom a Chinese ask addresses, what it asks for, and how far apart the two may sit inside one clause. */
const WHO = '(?:维护者|您|你)';
const PICK = '(?<!的)(?:确认|拍板|裁决|裁定|定夺|选择|选定|选一|决定|定一个)(?!的)';
const gap = (n) => `[^。；，;,\\n]{0,${n}}?`;

/** The 速读 line that says what the maintainer is asked to do, its "nothing" openings, and the asks it may carry. */
const BRIEF_LINE = /^[ \t]*(?:[-*+][ \t]+)?[*_]{0,3}要你做什么[*_]{0,3}[ \t]*[:：][ \t]*(.*)$/mu;
const BRIEF_NONE = /^(?:无|不需要|没有|none\b|nothing\b|n\/a\b)/iu;
const BRIEF_ASK = new RegExp(
  [
    `请(?:你|您)?${gap(12)}(?<!的)(?:确认|定夺|拍板|裁定|裁决|选)(?!的)`,
    '^(?:确认一[点下件]|裁定|裁决|定夺|拍板|定下)',
    `(?:需要|须|由|等)(?:你|您)${gap(12)}(?<!的)(?:定|选|裁|拍板|确认)(?!的)`,
  ].join('|'),
  'u',
);

/**
 * The closed roster (header). `scope: 'body'` rows are asked of a whole card or topic body; the `brief` row is the
 * 速读 line, asked of cards and pull requests alike. `example` fires the row and `control` does not; the self-test
 * runs both for every row.
 */
export const ASK_PHRASES = Object.freeze([
  Object.freeze({
    id: 'zh-please-confirm',
    scope: 'body',
    what: '请 + 维护者/您/你 + 确认/拍板/裁决/裁定/定夺/选择/决定, in one clause',
    re: new RegExp(`请${WHO}${gap(24)}${PICK}`, 'u'),
    example: '本专题让旁白在步骤里可见,请维护者在评审时确认。',
    control: '凡是请你拍板的问题,一律进决策箱。',
  }),
  Object.freeze({
    id: 'zh-awaiting-pick',
    scope: 'body',
    what: '需要/须/待/等 + 维护者/您/你 + the same verbs: options awaiting a pick',
    re: new RegExp(`(?:需要|须|待|等待|等)${WHO}${gap(16)}${PICK}`, 'u'),
    example: '选项 A 走平台内置通道,选项 B 走中转服务,需要你选一条路。',
    control: '生产发布由维护者确认后自己跑,本卡不碰生产。',
  }),
  Object.freeze({
    id: 'brief-action-ask',
    scope: 'brief',
    what: 'the 速读 line 「要你做什么」 asking to confirm, choose or rule (an approval or a merge is not one)',
    re: BRIEF_ASK,
    example: '- 要你做什么:请确认一点。这里让旁白显示在展开的步骤里。',
    control: '- 要你做什么:这是受管的工作流文件,需要你审批后才能合入。',
  }),
  Object.freeze({
    id: 'en-please-confirm',
    scope: 'body',
    what: '"please confirm / choose / pick / decide"',
    re: /\bplease\s+(?:confirm|choose|pick|decide)\b/iu,
    example: 'This departs from the earlier agreement; please confirm before card A lands.',
    control: 'The word "please confirm" is one of the phrases the sweep reads.',
  }),
  Object.freeze({
    id: 'en-awaiting-pick',
    scope: 'body',
    what: '"awaiting / waits on / needs / pending the maintainer\'s pick, choice, decision, ruling, word, …"',
    re: /\b(?:await(?:s|ing)?|waits?\s+(?:on|for)|waiting\s+(?:on|for)|needs?|pending)\s+(?:the\s+)?maintainer(?:'s|’s)\s+(?:pick|choice|decision|ruling|word|confirmation|call|answer|sign-?off)\b/iu,
    example: '## Proposed (needs the maintainer\'s pick of values)',
    control: 'Completion notices are not in this card and are left for a later card.',
  }),
]);

/**
 * `text` with everything that MENTIONS rather than says blanked (header): HTML comments, fenced code, `>` quotes,
 * code spans, and text inside CJK corner quotes, curly quotes or straight double quotes on one line. Pure.
 */
export function stripMentions(text) {
  const out = [];
  let fence = null;
  for (const line of String(text ?? '').replace(/\r\n?/gu, '\n').replace(/<!--[\s\S]*?-->/gu, ' ').split('\n')) {
    const m = /^[ \t]{0,3}(`{3,}|~{3,})/u.exec(line);
    if (fence !== null) {
      if (m && m[1][0] === fence[0] && m[1].length >= fence.length) fence = null;
      out.push('');
      continue;
    }
    if (m) {
      fence = m[1];
      out.push('');
      continue;
    }
    if (/^[ \t]*>/u.test(line)) {
      out.push('');
      continue;
    }
    out.push(
      line
        .replace(/`+[^`\n]*`+/gu, ' ')
        .replace(/「[^」\n]*」/gu, ' ')
        .replace(/『[^』\n]*』/gu, ' ')
        .replace(/“[^”\n]*”/gu, ' ')
        .replace(/"[^"\n]*"/gu, ' '),
    );
  }
  return out.join('\n');
}

const quoteOf = (s, cap = 80) => {
  const t = String(s ?? '').trim().replace(/\s+/gu, ' ');
  return t.length <= cap ? t : `${t.slice(0, cap)}…`;
};

/**
 * The 速读's 「要你做什么」 line of a body, read past mentions: `{ line, asks, quote }`, or null when the body has no
 * such line. `asks` is false for a line that opens 无 / 不需要 / 没有 / none, whatever its parenthesis says. Pure.
 */
export function briefAsk(text) {
  const m = BRIEF_LINE.exec(stripMentions(text));
  if (!m) return null;
  const value = m[1].trim();
  if (BRIEF_NONE.test(value)) return { line: quoteOf(value, 160), asks: false, quote: null };
  const hit = BRIEF_ASK.exec(value);
  return { line: quoteOf(value, 160), asks: hit !== null, quote: hit ? quoteOf(hit[0]) : null };
}

/** Every roster row a card or topic body fires, as `{ id, quote }`, in roster order. Pure. */
export function maintainerAsk(text) {
  const bare = stripMentions(text);
  const hits = [];
  for (const row of ASK_PHRASES) {
    if (row.scope === 'brief') {
      const brief = briefAsk(text);
      if (brief?.asks) hits.push({ id: row.id, quote: brief.quote });
      continue;
    }
    const m = row.re.exec(bare);
    if (m) hits.push({ id: row.id, quote: quoteOf(m[0]) });
  }
  return hits;
}

// ---------------------------------------------------------------------------
// The `Ruling-ref:` line — the existing reader, and what a held pull request's line must state
// ---------------------------------------------------------------------------

/**
 * A body's `Ruling-ref:` line as a held pull request owes it: `{ ok, state, value?, reason? }`, his words in
 * quotation marks, when, and where. The reader lives in `check-governed-merges.mjs`, beside the key and
 * `readOneBareLine`, so the queue guard's ruled-narrowing arm reads the same shape with the same function; it is
 * re-exported here for this file's callers. Pure.
 */
export { rulingRefReading };

// ---------------------------------------------------------------------------
// The hold on a pull request — pure
// ---------------------------------------------------------------------------

/** The same-repository cards a pull request body closes or is part of: `[{ number, how }]`, ascending. Pure. */
export function linkedCards(body) {
  const found = new Map();
  for (const [n, keyword] of closingKeywordTargets(body)) found.set(Number(n), keyword);
  for (const n of partOfTargets(body)) if (!found.has(Number(n))) found.set(Number(n), 'Part of');
  return [...found].map(([number, how]) => ({ number, how })).sort((a, b) => a.number - b.number);
}

const isOpenIssue = (card) => Boolean(card) && !card.pull_request && card.state !== 'closed';
const inBox = (card) => isOpenIssue(card) && labelsOf(card).includes(DECISION_INBOX_LABEL);

/** The same-repository parent a REST issue row names (`parent_issue_url`), or null. Pure. */
export function parentNumberOf(card, repo) {
  const m = /\/repos\/([^/]+\/[^/]+)\/issues\/([1-9][0-9]*)$/u.exec(String(card?.parent_issue_url ?? ''));
  return m && lower(m[1]) === lower(repo) ? Number(m[2]) : null;
}

/**
 * The verdict on ONE pull request (header: what holds it, what clears it). `cards` are the linked cards as read:
 * `{ number, how, card, parent: { number, card } | null }` — a card that is not on the board is absent. Pure.
 * Returns `{ held: [reason…], ruling, ok }`: `ok` is true when nothing holds it or its `Ruling-ref:` line reads.
 */
export function pullHoldVerdict({ body, cards = [] } = {}) {
  const held = [];
  const brief = briefAsk(body);
  if (brief?.asks) held.push(`its 维护者速读 asks the maintainer: 「要你做什么:${brief.line}」`);
  for (const c of cards) {
    if (inBox(c.card)) held.push(`#${c.number} (${c.how}) is in the decision box (\`${DECISION_INBOX_LABEL}\`)`);
    else if (c.parent && inBox(c.parent.card)) held.push(`#${c.parent.number}, the parent of #${c.number} (${c.how}), is in the decision box (\`${DECISION_INBOX_LABEL}\`)`);
  }
  const ruling = rulingRefReading(body);
  return { held, ruling, ok: held.length === 0 || ruling.ok };
}

/** What a held pull request is told to write. Pure. */
export const RULING_REF_FIX =
  `Add ONE line to the pull request body, at a line start: \`${RULING_REF_KEY}: 「his words, verbatim」 — the maintainer, where he said it, YYYY-MM-DD\`. ` +
  'Record the same ruling on the decision card first (verbatim words, place, time), then re-run this job: the body is read live, no new commit is needed.';

export function renderPullVerdict(number, v) {
  if (v.held.length === 0) return [`✓ #${number} — no ask to the maintainer holds it (its 速读 asks nothing and no card it names is in the decision box).`];
  const why = v.held.map((h) => `    · ${h}`);
  if (v.ok) return [`✓ #${number} — held, and cleared by its \`${RULING_REF_KEY}:\` line: ${quoteOf(v.ruling.value, 200)}`, ...why];
  return [`✗ #${number} — HELD: an ask to the maintainer is open and the ruling is not on this pull request (${v.ruling.reason}).`, ...why, `    ${RULING_REF_FIX}`];
}

// ---------------------------------------------------------------------------
// Reads — `get(path)` answers `{ status, json }` and is injected, so the self-test drives every branch
// ---------------------------------------------------------------------------

/** The authors a ruling comment is read from. Built at call time: `label-write.mjs` imports this file inside an import cycle. */
const trustedAuthors = () => recordTrustedAuthors(RELAY_COMMENT_AUTHOR);

/** A card's comments from the authors the record leg trusts, or null when the thread was not read whole. */
export async function readTrustedThread({ get, repo, number }) {
  const rows = [];
  for (let page = 1; page <= THREAD_PAGE_CAP; page += 1) {
    const r = await get(`/repos/${repo}/issues/${number}/comments?per_page=${PAGE_SIZE}&page=${page}`);
    if (r.status !== 200 || !Array.isArray(r.json)) return null;
    rows.push(...r.json);
    if (r.json.length < PAGE_SIZE) return rows.filter((row) => recordAuthorTrusted(row, trustedAuthors()));
  }
  return null;
}

/** The ruling record that answers a card's ask (header: a ruling record), or null. `thread` null is the body alone. Pure. */
export function askAnswer(card, thread) {
  return (inBox(card) ? rulingInBox(card?.body, thread) : governingCardRuling(card?.body, thread)) ?? null;
}

/** One card on the board: `{ status, card }`; 404 and 410 are "not on this board", every other miss is unread. */
async function readCard({ get, repo, number }) {
  const r = await get(`/repos/${repo}/issues/${number}`);
  if (r.status === 200 && r.json && typeof r.json === 'object') return { status: 'read', card: r.json };
  if (r.status === 404 || r.status === 410) return { status: 'absent', card: null };
  return { status: 'unread', card: null, http: r.status };
}

/**
 * Read and judge ONE pull request. Returns `{ number, verdict?, notes, prerequisite? }`; a number that is no pull
 * request (a merge-group subject naming an issue) is `{ skipped }`.
 */
export async function judgePull({ get, repo, number }) {
  const r = await get(`/repos/${repo}/pulls/${number}`);
  if (r.status === 404) return { number, skipped: `#${number} is not a pull request on ${repo}` };
  if (r.status !== 200 || !r.json) return { number, prerequisite: `GET /repos/${repo}/pulls/${number} answered HTTP ${r.status}` };
  const body = typeof r.json.body === 'string' ? r.json.body : '';
  const named = linkedCards(body);
  if (named.length > LINKED_CARD_CAP) return { number, prerequisite: `#${number} names ${named.length} cards, more than the ${LINKED_CARD_CAP} this check reads` };
  const cards = [];
  const notes = [];
  for (const { number: n, how } of named) {
    const c = await readCard({ get, repo, number: n });
    if (c.status === 'unread') return { number, prerequisite: `GET /repos/${repo}/issues/${n} answered HTTP ${c.http}` };
    if (c.status === 'absent') {
      notes.push(`#${n} (${how}) is not on ${repo}: not read, holds nothing`);
      continue;
    }
    const parentNumber = parentNumberOf(c.card, repo);
    let parent = null;
    if (parentNumber !== null) {
      const p = await readCard({ get, repo, number: parentNumber });
      if (p.status === 'unread') return { number, prerequisite: `GET /repos/${repo}/issues/${parentNumber} answered HTTP ${p.http}` };
      if (p.status === 'read') parent = { number: parentNumber, card: p.card };
    }
    cards.push({ number: n, how, card: c.card, parent });
  }
  return { number, body, cards, notes, merged: r.json.merged_at ?? null, author: r.json.user?.login ?? null, verdict: pullHoldVerdict({ body, cards }) };
}

// ---------------------------------------------------------------------------
// The dispatch hold — `label-write.mjs` calls this at step ②
// ---------------------------------------------------------------------------

const tick = (s) => `\`${s}\``;

/** The grade a `Ruling-ref:` line opens with (`Ruling-ref: priority:pN`, `filing-gate.md`): a ruling on the grade, not on an ask. */
const GRADE_MARK = /^[\s`'"*]*priority:[A-Za-z0-9_-]+/iu;

/**
 * Does a comment folded into a write cite the maintainer's answer — a line that opens `Ruling-ref:`, states
 * something, and is not a grade mark? The claim that dispatches a card after a ruling carries one. Pure.
 */
export function foldedAskRuling(text) {
  const key = `${RULING_REF_KEY}:`;
  return String(text ?? '').split(/\r?\n/u).some((line) => line.startsWith(key) && line.slice(key.length).trim() !== '' && !GRADE_MARK.test(line.slice(key.length)));
}

/**
 * Would this write put `pm:dispatched` on a card under an ask nobody has answered on record? Asked only of a write
 * that ADDS the label to an open issue; every other write costs zero reads and answers `{ asked: false }`.
 *
 *   card            step ①'s own read of the card (its body, labels and `parent_issue_url`).
 *   current/target  the label sets before and after the write.
 *   foldedRuling    the comment folded into the write carries a `Ruling-ref:` line that is not a grade mark: the
 *                   maintainer has answered and the claim cites it, so nothing is refused and nothing is read.
 *
 * Reads: the parent topic when the card names one, and the thread of each card that asks. Returns
 * `{ asked, refusal, note }`; a read that does not answer is a refusal, ⛔ never a pass.
 */
export async function dispatchAskHold({ repo, issue, card, isPull = false, current = [], target = [], foldedRuling = false, get }) {
  const has = (set, l) => (set ?? []).map(lower).includes(l);
  if (isPull || card?.state === 'closed' || !has(target, DISPATCHED_LABEL) || has(current, DISPATCHED_LABEL)) return { asked: false, refusal: null, note: null };
  if (foldedRuling) return { asked: true, refusal: null, note: `the folded comment carries a \`${RULING_REF_KEY}:\` line, so an ask on this card or its parent reads as answered there; no thread was read.` };
  const ref = `${repo}#${issue}`;
  const route =
    `An execution card under an open ask is held whether or not it is assigned or claimed: the legal route is ${tick(BLOCKED_LABEL)} with a body line ` +
    `\`Blocked-by: #N\` naming the decision card, in this same write (\`--add ${BLOCKED_LABEL}\`, with \`--clear-assignees\`: a parked card has no holder), and the ask ` +
    `itself goes into the decision box (${tick(DECISION_INBOX_LABEL)} on the card that asks). Once the maintainer has answered, record the ruling on that card ` +
    `(his words, where, when) and send this write again, or fold the claim (\`--comment-file\`) with a \`${RULING_REF_KEY}:\` line quoting him. ` +
    'A sentence that only mentions such an ask goes in quotation marks or a code span.';
  const rule = `${ASK_RULE_PATH}: 「${ASK_RULE_PHRASES[1]}」`;
  const subjects = [{ role: `${ref}'s own body`, number: issue, card }];
  const parentNumber = parentNumberOf(card, repo);
  if (parentNumber !== null) {
    const p = await readCard({ get, repo, number: parentNumber });
    if (p.status === 'unread') {
      return { asked: true, note: null, refusal: `the write puts ${tick(DISPATCHED_LABEL)} on ${ref}, and its parent topic ${repo}#${parentNumber} could not be read (HTTP ${p.http}), so nothing shows the topic asks the maintainer nothing — ${rule}. ${route}` };
    }
    if (p.status === 'read') subjects.push({ role: `its parent topic ${repo}#${parentNumber}`, number: parentNumber, card: p.card });
  }
  const open = [];
  for (const s of subjects) {
    if (!isOpenIssue(s.card)) continue;
    const phrases = maintainerAsk(s.card.body);
    const boxed = inBox(s.card);
    if (!boxed && phrases.length === 0) continue;
    const said = [boxed ? `is in the decision box (${tick(DECISION_INBOX_LABEL)})` : null, phrases.length ? `asks the maintainer (「${phrases[0].quote}」)` : null].filter(Boolean).join(' and ');
    const thread = await readTrustedThread({ get, repo, number: s.number });
    if (thread === null) {
      open.push(`${s.role} ${said}, and its thread could not be read, so nothing shows a ruling record`);
      continue;
    }
    if (askAnswer(s.card, thread) === null) open.push(`${s.role} ${said}, and that card carries no ruling record (no body \`Ruled:\` line, no \`Ruling\` or first-line \`${RULING_REF_KEY}:\` comment by the fleet or an approver)`);
  }
  if (open.length === 0) return { asked: true, refusal: null, note: `no open ask: ${subjects.length === 2 ? 'neither the card nor its parent topic' : 'the card'} carries an unanswered ask to the maintainer.` };
  return { asked: true, note: null, refusal: `the write puts ${tick(DISPATCHED_LABEL)} on ${ref} while an ask to the maintainer is open — ${open.join('; ')} — ${rule}. ${route}` };
}

// ---------------------------------------------------------------------------
// The sweep row — `first-touch-sweep.mjs` calls this over the walk it already paid for
// ---------------------------------------------------------------------------

export const ASK_ROW = 'asks the maintainer outside the decision box, with no ruling on record';

/**
 * The first-touch row (header). `issues` and `pulls` are the open rows of ONE walk; `excluded` is the sweep's own
 * exclusion list. Reads one thread per card that asks outside the box (to see a ruling recorded as a comment).
 * Returns `{ cards, pulls, unread }`:
 *
 *   cards   `{ issue, phrases, children }` — an open card or topic whose body asks, outside the box, unanswered;
 *           `children` are the open cards of the walk whose parent it is: the execution cards the touch blocks.
 *   pulls   `{ pull, line, cards }` — an open pull request whose 速读 asks, with no readable `Ruling-ref:` line,
 *           none of whose open linked cards (or their parents) is in the box; `cards` are those linked cards.
 *   unread  the numbers whose thread could not be read: listed as asking, and the run is INCOMPLETE.
 */
export async function sweepAsks({ issues = [], pulls = [], repo, excluded = [], get }) {
  const skip = (card) => labelsOf(card).some((l) => excluded.includes(l));
  const byNumber = new Map(issues.map((i) => [i.number, i]));
  const cards = [];
  const unread = [];
  for (const issue of issues) {
    if (skip(issue) || !isOpenIssue(issue) || inBox(issue)) continue;
    const phrases = maintainerAsk(issue.body);
    if (phrases.length === 0) continue;
    if (governingCardRuling(issue.body, null) !== null) continue;
    const thread = await readTrustedThread({ get, repo, number: issue.number });
    if (thread === null) unread.push(issue.number);
    else if (askAnswer(issue, thread) !== null) continue;
    cards.push({ issue, phrases, children: issues.filter((c) => parentNumberOf(c, repo) === issue.number && !skip(c)) });
  }
  const asking = [];
  for (const pull of pulls) {
    const brief = briefAsk(pull?.body);
    if (!brief?.asks || rulingRefReading(pull.body).ok) continue;
    const linked = linkedCards(pull.body).map((l) => ({ ...l, card: byNumber.get(l.number) ?? null }));
    const boxed = linked.some((l) => inBox(l.card) || inBox(byNumber.get(parentNumberOf(l.card, repo))));
    if (!boxed) asking.push({ pull, line: brief.line, cards: linked });
  }
  return { cards, pulls: asking, unread };
}

// ---------------------------------------------------------------------------
// The round line — decisions without a record
// ---------------------------------------------------------------------------

export const ROUND_LINE_KEY = 'decisions without a record';

/**
 * The seat that held a card's thread: the signer of the newest signed comment on it, else of its body, else null.
 * Every seat writes through one relay account, so the account that moved a label or opened a pull request names
 * no seat; the signature line a seat's comment opens with does. Pure.
 */
export function threadHolder(card, thread) {
  for (const row of [...(thread ?? [])].reverse()) {
    const sig = readSignatureLine(row?.body);
    if (sig) return `${sig.lane}@${sig.account}`;
  }
  const sig = readSignatureLine(card?.body);
  return sig ? `${sig.lane}@${sig.account}` : null;
}

/**
 * The triage round's line (header): inside the window, every card that LEFT the decision box, and every merged
 * pull request that was held (its 速读 asks, or a card it names or that card's parent asks or is in the box), where
 * the card carries no ruling record. Returns `{ misses, complete, why, prerequisite? }`; `misses` are
 * `{ card, how, who }`, `who` being the seat to knock (`threadHolder`). Report-only: ⛔ nothing is written, the
 * knock is the round's.
 */
export async function roundMisses({ get, repo, sinceMs }) {
  const why = [];
  const misses = new Map();
  const held = new Map();
  const recordOn = async (number, card) => {
    const thread = await readTrustedThread({ get, repo, number });
    if (thread === null) return undefined;
    held.set(number, threadHolder(card, thread));
    return askAnswer(card, thread);
  };
  const whoOf = (number, login) => held.get(number) ?? `${login} (the card carries no seat signature)`;
  const add = (number, how, who) => {
    if (!misses.has(number)) misses.set(number, { card: number, how, who });
  };

  // ① left the box: `unlabeled needs-user-decision` events, newest first.
  const left = new Map();
  let walked = false;
  for (let page = 1; page <= ROUND_PAGE_CAP; page += 1) {
    const r = await get(`/repos/${repo}/issues/events?per_page=${PAGE_SIZE}&page=${page}`);
    if (r.status !== 200 || !Array.isArray(r.json)) return { prerequisite: `GET /repos/${repo}/issues/events page ${page} answered HTTP ${r.status}` };
    let past = false;
    for (const e of r.json) {
      if (Date.parse(e?.created_at ?? '') < sinceMs) {
        past = true;
        continue;
      }
      if (e?.event === 'unlabeled' && lower(e?.label?.name ?? '') === DECISION_INBOX_LABEL && e?.issue?.number && !e.issue.pull_request && !left.has(e.issue.number)) left.set(e.issue.number, e);
    }
    if (past || r.json.length < PAGE_SIZE) {
      walked = true;
      break;
    }
  }
  if (!walked) why.push(`the issue events walk hit its ceiling of ${ROUND_PAGE_CAP} pages inside the window`);
  for (const [number, e] of left) {
    const c = await readCard({ get, repo, number });
    if (c.status === 'unread') return { prerequisite: `GET /repos/${repo}/issues/${number} answered HTTP ${c.http}` };
    if (c.status === 'absent' || inBox(c.card)) continue;
    const record = await recordOn(number, c.card);
    if (record === undefined) why.push(`the thread of #${number} could not be read`);
    else if (record === null) add(number, `left the decision box at ${String(e.created_at).slice(0, 16)}Z with no ruling record`, whoOf(number, e.actor?.login ?? 'an unread actor'));
  }

  // ② a held pull request merged: closed pulls by last update, newest first.
  walked = false;
  const merged = [];
  for (let page = 1; page <= ROUND_PAGE_CAP; page += 1) {
    const r = await get(`/repos/${repo}/pulls?state=closed&sort=updated&direction=desc&per_page=${PAGE_SIZE}&page=${page}`);
    if (r.status !== 200 || !Array.isArray(r.json)) return { prerequisite: `GET /repos/${repo}/pulls page ${page} answered HTTP ${r.status}` };
    let past = false;
    for (const p of r.json) {
      if (Date.parse(p?.updated_at ?? '') < sinceMs) {
        past = true;
        continue;
      }
      if (p?.merged_at && Date.parse(p.merged_at) >= sinceMs) merged.push(p);
    }
    if (past || r.json.length < PAGE_SIZE) {
      walked = true;
      break;
    }
  }
  if (!walked) why.push(`the merged pull requests walk hit its ceiling of ${ROUND_PAGE_CAP} pages inside the window`);
  for (const p of merged) {
    const body = typeof p.body === 'string' ? p.body : '';
    const briefAsks = briefAsk(body)?.asks === true;
    const named = linkedCards(body).slice(0, LINKED_CARD_CAP);
    if (!briefAsks && named.length === 0) continue;
    const subjects = [];
    for (const { number: n } of named) {
      const c = await readCard({ get, repo, number: n });
      if (c.status === 'unread') return { prerequisite: `GET /repos/${repo}/issues/${n} answered HTTP ${c.http}` };
      if (c.status !== 'read' || c.card.pull_request) continue;
      subjects.push({ number: n, card: c.card });
      const parentNumber = parentNumberOf(c.card, repo);
      if (parentNumber === null || subjects.some((s) => s.number === parentNumber)) continue;
      const parent = await readCard({ get, repo, number: parentNumber });
      if (parent.status === 'unread') return { prerequisite: `GET /repos/${repo}/issues/${parentNumber} answered HTTP ${parent.http}` };
      if (parent.status === 'read') subjects.push({ number: parentNumber, card: parent.card });
    }
    // The decision card is the one that asks or sits in the box; a 速读-only ask is owed on every card it names.
    const deciding = subjects.filter((s) => inBox(s.card) || maintainerAsk(s.card.body).length > 0);
    for (const s of deciding.length ? deciding : briefAsks ? subjects : []) {
      const record = await recordOn(s.number, s.card);
      if (record === undefined) why.push(`the thread of #${s.number} could not be read`);
      else if (record === null) add(s.number, `its execution pull request #${p.number} merged at ${String(p.merged_at).slice(0, 16)}Z with no ruling record on the card`, whoOf(s.number, p.user?.login ?? 'an unread author'));
    }
  }
  return { misses: [...misses.values()].sort((a, b) => a.card - b.card), complete: why.length === 0, why };
}

/** What `--round` prints under a non-empty list: the shape a record is read in (header: a ruling record). */
export const ROUND_RECORD_SHAPE =
  'A ruling record is a comment whose first content line opens in a ruling shape (`RULING_COMMENT_SHAPES` in check-half-states.mjs; the charter spelling is `Ruling:`, lanes/director.md), or a body line `Ruled: COMMENT_ID …`. ' +
  'A ruling written in any other shape is read by no patrol, so its card is listed here until the record is re-posted in that shape.';

/** The line the round record carries: zero, or the list. Pure. */
export function renderRoundLine(r) {
  const tail = r.complete ? '' : ` — INCOMPLETE: ${r.why.join('; ')}. ⛔ Not zero: re-run when the reads answer.`;
  if (r.misses.length === 0) return `${ROUND_LINE_KEY}: 0${tail}`;
  return `${ROUND_LINE_KEY}: ${r.misses.length} — ${r.misses.map((m) => `#${m.card} (${m.how}; knock ${m.who})`).join(' · ')}${tail}`;
}

// ---------------------------------------------------------------------------
// The event — which pull requests this run judges
// ---------------------------------------------------------------------------

/** The first-parent commit subjects of a merge group, or null when git cannot say. */
function groupSubjects(baseSha, headSha) {
  try {
    return execFileSync('git', ['log', '--first-parent', '--format=%s', `${baseSha}..${headSha}`], { cwd: fileURLToPath(REPO_ROOT), encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).split('\n').filter(Boolean);
  } catch {
    return null;
  }
}

/**
 * The pull requests an event names (header): `{ numbers, label }`, plus `prerequisite` on a merge group that was
 * not read whole. `subjects(base, head)` is injected. Pure but for that reader. An event that names none answers
 * an empty list, which the caller prints and exits 0 on.
 *
 * ⛔ A merge group is the exception, and it fails closed: `prerequisite` is set, and the caller exits 3 before any
 * request, when its commits could not be listed or when it names no pull request. `numbers` is then only what
 * was read (the head ref's, or nothing) and is ⛔ never judged as the group: the head ref of a group of several
 * names its last pull request alone (`pullNumberFromQueueRef`), so judging it would pass the others unread.
 */
export function eventPulls({ eventName, payload, subjects = groupSubjects } = {}) {
  if (eventName === 'pull_request' || eventName === 'pull_request_target') {
    const n = Number(payload?.pull_request?.number);
    return Number.isInteger(n) && n > 0 ? { numbers: [n], label: `pull request #${n}` } : { numbers: [], label: `a ${eventName} payload naming no pull request` };
  }
  if (eventName === 'merge_group') {
    const group = payload?.merge_group ?? {};
    const label = `merge group ${group.head_ref ?? '(no head ref)'}`;
    const found = new Set();
    const named = pullNumberFromQueueRef(group.head_ref);
    if (named !== null) found.add(named);
    const ranged = Boolean(group.base_sha && group.head_sha);
    const answer = ranged ? subjects(group.base_sha, group.head_sha) : null;
    const lines = Array.isArray(answer) ? answer : null;
    for (const s of lines ?? []) {
      const n = pullNumberFromSubject(s);
      if (n !== null) found.add(n);
    }
    const numbers = [...found].sort((a, b) => a - b);
    if (lines === null) {
      const why = ranged
        ? `\`git log --first-parent ${group.base_sha}..${group.head_sha}\` did not answer in this checkout`
        : 'the event payload carries no `base_sha` and `head_sha` to list them between';
      const partial = named === null ? 'its head ref names no pull request either' : `its head ref names #${named}, which in a group of several is only the last one`;
      return { numbers, label, prerequisite: `the commits of ${label} could not be listed (${why}), so the pull requests it lands are not known; ${partial}` };
    }
    if (numbers.length === 0) {
      return { numbers, label, prerequisite: `${label} names no pull request: none of its ${lines.length} first-parent commit subject(s) names one and its head ref is not a merge-queue ref, so nothing it lands was read` };
    }
    return { numbers, label };
  }
  return { numbers: [], label: `event '${eventName ?? '(none)'}'` };
}

// ---------------------------------------------------------------------------
// CLI
// ---------------------------------------------------------------------------

export const KNOWN_FLAGS = Object.freeze(['--round', '--self-test', '--help', '-h']);
export const KNOWN_OPTIONS = Object.freeze(['pr', 'repo', 'since']);

export function parseOptions(argv, { env = {} } = {}) {
  const opts = { help: false, round: false, pr: null, repo: null, sinceMs: NaN };
  for (const arg of argv ?? []) {
    if (arg === '--help' || arg === '-h') opts.help = true;
    else if (arg === '--round') opts.round = true;
    else {
      const m = /^--([a-z]+)=(.*)$/u.exec(arg);
      if (!m || !KNOWN_OPTIONS.includes(m[1])) return { ok: false, error: `\`${arg}\` is not an argument this tool takes. Flags: ${KNOWN_FLAGS.join(' ')}; options: ${KNOWN_OPTIONS.map((o) => `--${o}=…`).join(' ')}.` };
      if (m[1] === 'repo') opts.repo = m[2];
      if (m[1] === 'pr') {
        if (!/^[1-9][0-9]*$/u.test(m[2])) return { ok: false, error: `--pr must be a pull request number, got \`${m[2]}\`` };
        opts.pr = Number(m[2]);
      }
      if (m[1] === 'since') {
        opts.sinceMs = Date.parse(m[2]);
        if (!Number.isFinite(opts.sinceMs)) return { ok: false, error: `--since must be an ISO time, got \`${m[2]}\`` };
      }
    }
  }
  if (!opts.repo) opts.repo = env.GITHUB_REPOSITORY || resolveSweepRepo(env).repo;
  if (!/^[\w.-]+\/[\w.-]+$/u.test(opts.repo)) return { ok: false, error: `--repo must be owner/name, got \`${opts.repo}\`` };
  if (opts.round && !Number.isFinite(opts.sinceMs)) return { ok: false, error: '--round needs --since=ISO (the last round record\'s time): a round line over no window is not a reading' };
  if (!opts.round && Number.isFinite(opts.sinceMs)) return { ok: false, error: '--since goes with --round' };
  if (opts.round && opts.pr !== null) return { ok: false, error: '--round and --pr are two different readings' };
  return { ok: true, options: opts };
}

const USAGE = [
  'check-pr-ruling-ref — a pull request held by an ask to the maintainer fails until its body carries a Ruling-ref: line.',
  '',
  '  node scripts/pm/check-pr-ruling-ref.mjs                      the pull request(s) of this CI event',
  '  node scripts/pm/check-pr-ruling-ref.mjs --pr=N [--repo=OWNER/NAME]',
  '  node scripts/pm/check-pr-ruling-ref.mjs --round --since=ISO  the round\'s "decisions without a record" line',
  '  node scripts/pm/check-pr-ruling-ref.mjs --self-test',
  '',
  '  Exits: 0 clear · 1 held with no Ruling-ref: line · 2 usage · 3 prerequisite (a read refused, or a merge group not read whole) · 4 --round INCOMPLETE.',
].join('\n');

/** The waits (ms) before each retry of a live read that answered 5xx or not at all (header). */
export const RETRY_WAITS_MS = Object.freeze([2000, 5000, 10000]);

/**
 * The live reader. `fetchImpl`, `sleep` and `waits` are injected so the self-test drives the retry with no
 * network and no clock; `note` hears each retry. Only a 5xx or a status-0 answer is retried (header).
 */
function liveGet(token, { fetchImpl = fetch, sleep = (ms) => new Promise((done) => setTimeout(done, ms)), waits = RETRY_WAITS_MS, note = () => {} } = {}) {
  const once = async (path) => {
    try {
      const res = await fetchImpl(`${API}${path}`, {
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
  return async (path) => {
    let r = await once(path);
    for (const [i, ms] of waits.entries()) {
      if (r.status !== 0 && r.status < 500) return r;
      note(`ℹ️  GET ${path} answered ${r.status === 0 ? `no response (${r.detail})` : `HTTP ${r.status}`}; retry ${i + 1} of ${waits.length} in ${ms / 1000} s.`);
      await sleep(ms);
      r = await once(path);
    }
    return r;
  };
}

export async function main(argv, deps = {}) {
  const env = deps.env ?? process.env;
  const out = deps.log ?? ((l) => console.log(l));
  const err = deps.error ?? ((l) => console.error(l));
  const parsed = parseOptions(argv, { env });
  if (!parsed.ok) {
    err(`check-pr-ruling-ref: ${parsed.error}`);
    err(USAGE);
    return EXIT_USAGE;
  }
  const o = parsed.options;
  if (o.help) {
    out(USAGE);
    return EXIT_OK;
  }
  const get = deps.get ?? liveGet(env.GITHUB_TOKEN ?? env.GH_TOKEN ?? '', { fetchImpl: deps.fetch, sleep: deps.sleep, note: err });
  if (o.round) {
    const r = await roundMisses({ get, repo: o.repo, sinceMs: o.sinceMs });
    if (r.prerequisite) {
      err(`check-pr-ruling-ref: PREREQUISITE NOT MET — ${r.prerequisite}. ⛔ No line: nothing was read.`);
      return EXIT_PREREQUISITE;
    }
    out(renderRoundLine(r));
    if (r.misses.length > 0) out(`  ${ROUND_RECORD_SHAPE}`);
    return r.complete ? EXIT_OK : EXIT_INCOMPLETE;
  }
  let named;
  if (o.pr !== null) named = { numbers: [o.pr], label: `pull request #${o.pr} (--pr)` };
  else {
    let payload = null;
    try {
      payload = env.GITHUB_EVENT_PATH ? JSON.parse((deps.readText ?? ((p) => readFileSync(p, 'utf8')))(env.GITHUB_EVENT_PATH)) : null;
    } catch (e) {
      err(`check-pr-ruling-ref: PREREQUISITE NOT MET — the event payload at GITHUB_EVENT_PATH could not be read (${e?.message ?? 'read threw'}). ⛔ No verdict.`);
      return EXIT_PREREQUISITE;
    }
    named = eventPulls({ eventName: env.GITHUB_EVENT_NAME, payload, subjects: deps.subjects });
  }
  if (named.prerequisite) {
    err(`check-pr-ruling-ref: PREREQUISITE NOT MET — ${named.prerequisite}. ⛔ No verdict and no request made: a merge group read in part is never a pass.`);
    return EXIT_PREREQUISITE;
  }
  if (named.numbers.length === 0) {
    out(`check-pr-ruling-ref: ${named.label} names no pull request — nothing to judge, no request made.`);
    return EXIT_OK;
  }
  out(`check-pr-ruling-ref — ${o.repo} · ${named.label}`);
  let heldOpen = 0;
  for (const number of named.numbers) {
    const j = await judgePull({ get, repo: o.repo, number });
    if (j.prerequisite) {
      err(`check-pr-ruling-ref: PREREQUISITE NOT MET — ${j.prerequisite}. ⛔ No verdict: a read that did not answer is never a pass.`);
      return EXIT_PREREQUISITE;
    }
    if (j.skipped) {
      out(`· ${j.skipped} — not judged.`);
      continue;
    }
    for (const line of renderPullVerdict(number, j.verdict)) out(line);
    for (const note of j.notes) out(`    ℹ️ ${note}`);
    if (!j.verdict.ok) heldOpen += 1;
  }
  if (heldOpen > 0) {
    err(`✗ check-pr-ruling-ref: ${heldOpen} pull request(s) held by an ask to the maintainer with no \`${RULING_REF_KEY}:\` line.`);
    return EXIT_HELD;
  }
  out('✓ check-pr-ruling-ref: no pull request here is held without its ruling on record.');
  return EXIT_OK;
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
  'the rule text: every phrase this file is built from is in the file that writes it': 4,
  'the phrase roster: every row fires on its example and is silent on its control, and a mention is not an ask': 16,
  'the 速读 line: an ask to confirm, choose or rule is read; nothing, an approval and a merge are not': 12,
  'the Ruling-ref line: the existing reader, plus his words, where and when': 9,
  'the hold on a pull request: an asking 速读 or a card in the decision box, cleared only by the line': 11,
  'the event: which pull requests a run judges, and what an unread answer means': 21,
  'the live reader: a 5xx or a dropped connection is retried on a bounded schedule, a 4xx is final': 10,
  'the dispatch hold: pm:dispatched under an open ask is refused, pm:blocked is the route': 12,
  'the sweep row: asks outside the decision box, their execution cards and their pull requests': 9,
  'the round line: decisions without a record, zero or the list': 10,
  'the replay: the topic, its execution card and its pull request, as fixtures': 8,
});
const SELF_TEST_BATTERY_FLOOR = 10;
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
  const BOT = { login: RELAY_COMMENT_AUTHOR };
  const card = (number, labels, extra = {}) => ({ number, state: 'open', title: `card ${number}`, body: '', labels: labels.map((name) => ({ name })), ...extra });
  const parentUrl = (n) => `https://api.github.com/repos/${REPO}/issues/${n}`;
  const ids = (text) => maintainerAsk(text).map((h) => h.id);
  /** A board: issues and pulls by number, threads by number; every path else is a 404. `seen` records each read. */
  const boardOf = ({ issues = {}, pullsByNumber = {}, threads = {}, extra = {} } = {}) => {
    const seen = [];
    const get = async (path) => {
      seen.push(path);
      if (path in extra) return extra[path];
      let m = /\/issues\/(\d+)\/comments\?per_page=100&page=(\d+)$/u.exec(path);
      if (m) return { status: 200, json: Number(m[2]) === 1 ? (threads[m[1]] ?? []) : [] };
      m = /\/pulls\/(\d+)$/u.exec(path);
      if (m) return m[1] in pullsByNumber ? { status: 200, json: pullsByNumber[m[1]] } : { status: 404, json: { message: 'Not Found' } };
      m = /\/issues\/(\d+)$/u.exec(path);
      if (m) return m[1] in issues ? { status: 200, json: issues[m[1]] } : { status: 404, json: { message: 'Not Found' } };
      return { status: 404, json: { message: 'Not Found' } };
    };
    return { get, seen };
  };

  // The measured case, as the three bodies read on the board (abridged to the lines that matter).
  const TOPIC_BODY = '## 已定\n\n1. **用请求字段声明能力。**\n\n与原约定不同的一点:cloud#5093 当时约定不为「旁白可见」另开卡。本专题让旁白在步骤里可见,请维护者在评审时确认。\n\n## 验收\n\n1. 问答助手的答复边写边显示。';
  const CARD_BODY = 'Part of the topic https://github.com/objectstack-ai/objectstack/issues/40244.\n\n## What to do\n\n- [ ] **Request contract.** `AiAgentChatRequestSchema` declares an optional `streamRounds: boolean`.';
  const PULL_BODY = 'Fixes #40245\n\nPart of #40244\n\nClause-②: yes (widening)\nMetadata-protocol: added\n\n## 维护者速读\n- 用户能看到什么变化:单独合入时几乎没有变化。\n- 为什么做:现在答复要整篇写完才一次性出现。\n- 出错会怎样:不认识新字段的服务端会忽略它;可直接撤回。\n- 要你做什么:请确认一点。cloud#5093 当时约定不为「旁白可见」另开卡;这里让旁白显示在展开的步骤里,仍不保存。\n\n## What changes\n';
  const RULING_LINE = 'Ruling-ref: 「选过了,就是 A」 — the maintainer, on the triage seat\'s thread, 2026-12-08T09:08Z';
  const RULING_COMMENT = { id: 7511929181, user: BOT, created_at: '2026-12-08T09:10:34Z', body: 'triage@os-example · os-example · session_01EXAMPLE0000000000000000\n\n## Ruling: A\n\n> 选过了,就是 A\n\nThe maintainer, on the triage seat\'s thread at 2026-12-08T09:08Z.' };
  const topic = (extra = {}) => card(40244, ['pm:epic', 'area:ai'], { body: TOPIC_BODY, ...extra });
  const child = (labels = ['priority:p2', 'area:ai'], extra = {}) => card(40245, labels, { body: CARD_BODY, parent_issue_url: parentUrl(40244), assignees: [{ login: 'os-example' }], ...extra });

  battery('the rule text: every phrase this file is built from is in the file that writes it');
  {
    const read = (p) => readFileSync(new URL(p, REPO_ROOT), 'utf8');
    const rule = read(ASK_RULE_PATH);
    t('every ask-rule phrase is a substring of triage-duties.md (a reworded rule reds here)', ASK_RULE_PHRASES.filter((p) => !rule.includes(p)), []);
    t('…and the rule names this script, so the round reaches it', rule.includes('scripts/pm/check-pr-ruling-ref.mjs --round'));
    t('the record rule is in decision-analysis.md', read(RECORD_RULE_PATH).includes(RECORD_RULE_PHRASE));
    t('…and the dev agent\'s half is in os-dev.md', read(DEV_RULE_PATH).includes(DEV_RULE_PHRASE));
  }

  battery('the phrase roster: every row fires on its example and is silent on its control, and a mention is not an ask');
  {
    for (const row of ASK_PHRASES) {
      t(`⭐ ${row.id}: its example fires it`, ids(row.example).includes(row.id));
      t(`${row.id}: its control is silent on every row`, ids(row.control), []);
    }
    t('the roster is closed at five rows, each with an id, an example and a control', [ASK_PHRASES.length, ASK_PHRASES.every((r) => r.id && r.example && r.control && r.re instanceof RegExp)], [5, true]);
    t('⛔ a phrase inside 「…」, “…”, "…" or a code span is a mention', ids('The sweep reads 「请维护者在评审时确认」, “please confirm”, "needs the maintainer\'s pick" and `请你拍板`.'), []);
    t('⛔ a phrase in a fenced block or a `>` quote is a mention', ids('```\n请维护者确认\n```\n> please confirm the direction\n'), []);
    t('⛔ a verb followed or preceded by 的 names a kind of thing: 「请你拍板的问题」, 「请对照你的裁决」', [ids('凡是请你拍板的问题都进决策箱。'), ids('- 要你做什么:请亲手审读并合并,后缀规则请对照你的裁决原话看一眼。')], [[], []]);
    t('the ask and its address must share a clause: a comma or a full stop between them ends the reach', ids('请维护者先看一眼。下一步再确认范围。'), []);
    t('the quote a hit reports is the matched words', maintainerAsk('方向不同,需要您决定:要不要新开这个入口?')[0], { id: 'zh-awaiting-pick', quote: '需要您决定' });
  }

  battery('the 速读 line: an ask to confirm, choose or rule is read; nothing, an approval and a merge are not');
  {
    const asks = (value) => briefAsk(`## 维护者速读\n- 为什么做:x\n- 要你做什么:${value}\n`)?.asks;
    t('⭐ 「请确认一点」 asks', asks('请确认一点。这里让旁白显示在展开的步骤里。'));
    t('「裁定…」 and 「裁决一件事」 opening the line ask', [asks('裁定冷启动进度条那一条验收。'), asks('裁决一件事——升级是拦下、改名,还是照原样迁移。')], [true, true]);
    t('「由你在卡上裁决」, 「需要你定一个」, 「另请定夺」 and 「定下用哪个」 ask', [asks('主色要不要换回品牌靛蓝,由你在卡上裁决。'), asks('报表类型的叫法需要你定一个;其余无。'), asks('这是受管文件改动,需要你亲手合并;另请定夺下方的上限依据一事。'), asks('定下用哪个云端组织作为官方发布方。')], [true, true, true, true]);
    t('⛔ 「无」 asks nothing, whatever its parenthesis says', [asks('无。'), asks('无(生产环境发布仍由你确认后自己跑,本次不碰)。'), asks('不需要。'), asks('无;规则和工具改动照常由你批。')], [false, false, false, false]);
    t('⛔ an approval or a merge is the landing act, not an ask', [asks('这是守卫工具改动,需要你审批后才能合入。'), asks('批准合入(受治理面,人工合并)。'), asks('技能包属于受管面,请审阅后由你合入。'), asks('审阅并决定是否合并。')], [false, false, false, false]);
    t('⛔ a bare line-opening 确认 beside a consent to merge is the narrowing approval, not an ask', asks('确认这是一个破坏性收紧,并在合并前给出同意。'), false);
    t('⛔ a ruling already given, told in the past tense, is not an ask', asks('本 PR 无需操作。四个问题都已拍板。'), false);
    t('a body with no such line reads null, not "asks nothing"', briefAsk('## What changes\n\nplease see below'), null);
    t('the line is read behind a bullet, bold marks and a full-width or ASCII colon', [briefAsk('* **要你做什么**: 请确认方案')?.asks, briefAsk('要你做什么:请你选一个')?.asks], [true, true]);
    t('the line it reports is the value, mentions blanked', briefAsk('- 要你做什么:请确认一点。当时约定不为「旁白可见」另开卡。').line, '请确认一点。当时约定不为 另开卡。');
    t('⛔ a 速读 line quoted in a code span or in 「…」 is a mention', [briefAsk('The line `- 要你做什么:请确认` is read.'), briefAsk('PR 速读写了「要你做什么:请确认一点」。')], [null, null]);
    t('a card\'s own 速读 line is one of the rows its body is asked', ids('## 维护者速读\n- 是什么:x\n- 要你做什么:请确认方案 A。\n'), ['brief-action-ask']);
  }

  battery('the Ruling-ref line: the existing reader, plus his words, where and when');
  {
    const r = (line) => rulingRefReading(`Fixes #1\n\n${line}\n\n## What changes\n`);
    t('⭐ words in corner quotes, a place and a date read', [r(RULING_LINE).ok, r(RULING_LINE).state], [true, 'read']);
    t('curly quotes and a bare date read too', r('Ruling-ref: “go with A” — the maintainer, card thread, 2026-12-08').ok);
    t('a body with no line is missing', [r('').ok, r('').state], [false, 'missing']);
    t('⛔ a line with no quotation lacks his words', [r('Ruling-ref: the maintainer chose A on the card thread, 2026-12-08').state, r('Ruling-ref: the maintainer chose A on the card thread, 2026-12-08').reason.includes('words in quotation marks')], ['thin', true]);
    t('⛔ a line with no date lacks when', r('Ruling-ref: 「就是 A」 — the maintainer, on the card thread').reason.includes('when they were said'));
    t('⛔ a quotation and a date alone lack where', r('Ruling-ref: 「就是 A」 2026-12-08').reason.includes('where they were said'));
    t('⛔ two lines, a quoted line and a fenced line are unreadable — the existing reader\'s verdicts, not re-spelled', [r(`${RULING_LINE}\n${RULING_LINE}`).state, r(`> ${RULING_LINE}`).state, r(`\`\`\`\n${RULING_LINE}\n\`\`\``).state], ['unreadable', 'unreadable', 'unreadable']);
    t('the reader is the imported one: the same body reads the same value there', readOneBareLine(`x\n${RULING_LINE}\n`, RULING_REF_KEY, null).value, r(RULING_LINE).value);
    t('the key is the one the `Rule-change: ruled` split reads', RULING_REF_KEY, 'Ruling-ref');
    t('the shape reader is the register module\'s own function, re-exported: the queue guard\'s arm reads the same one', (await import('./check-governed-merges.mjs')).rulingRefReading === rulingRefReading);
  }

  battery('the hold on a pull request: an asking 速读 or a card in the decision box, cleared only by the line');
  {
    const plain = 'Fixes #7\n\n## 维护者速读\n- 要你做什么:无。\n';
    const linked = (labels, parent = null) => [{ number: 7, how: 'Fixes', card: card(7, labels), parent }];
    t('a pull request that asks nothing and names no boxed card is not held, with no line at all', [pullHoldVerdict({ body: plain, cards: linked(['pm:dispatched']) }).held, pullHoldVerdict({ body: plain, cards: linked(['pm:dispatched']) }).ok], [[], true]);
    t('⭐ an asking 速读 holds it, and without the line it fails', [pullHoldVerdict({ body: PULL_BODY }).held.length, pullHoldVerdict({ body: PULL_BODY }).ok], [1, false]);
    t('⭐ …and the line clears it', pullHoldVerdict({ body: `${PULL_BODY}\n${RULING_LINE}\n` }).ok);
    t('⭐ a card it closes that sits in the decision box holds it', [pullHoldVerdict({ body: plain, cards: linked(['needs-user-decision']) }).ok, pullHoldVerdict({ body: plain, cards: linked(['needs-user-decision']) }).held[0]], [false, '#7 (Fixes) is in the decision box (`needs-user-decision`)']);
    t('⭐ …and so does that card\'s parent', pullHoldVerdict({ body: plain, cards: linked(['pm:blocked'], { number: 3, card: card(3, ['pm:epic', 'needs-user-decision']) }) }).held[0], '#3, the parent of #7 (Fixes), is in the decision box (`needs-user-decision`)');
    t('…cleared by the line as well', pullHoldVerdict({ body: `${plain}\n${RULING_LINE}\n`, cards: linked(['needs-user-decision']) }).ok);
    t('⛔ a CLOSED card still carrying the label is residue and holds nothing; neither does a pull request row', [pullHoldVerdict({ body: plain, cards: [{ number: 7, how: 'Fixes', card: card(7, ['needs-user-decision'], { state: 'closed' }), parent: null }] }).held, pullHoldVerdict({ body: plain, cards: [{ number: 7, how: 'Fixes', card: card(7, ['needs-user-decision'], { pull_request: {} }), parent: null }] }).held], [[], []]);
    t('the label compares case-insensitively', pullHoldVerdict({ body: plain, cards: linked(['Needs-User-Decision']) }).ok, false);
    t('linked cards: every closing keyword and `Part of`, once each, ascending', linkedCards('Fixes #40245\n\nPart of #40244\nCloses #9 and resolves #40245'), [{ number: 9, how: 'Closes' }, { number: 40244, how: 'Part of' }, { number: 40245, how: 'Fixes' }]);
    t('⛔ a card named in a code span, or one of another repository, is not linked', linkedCards('`Fixes #5` is the spelling. Part of objectstack-ai/cloud#5574.'), []);
    t('the failing verdict prints why it is held and the exact line to write', renderPullVerdict(40277, pullHoldVerdict({ body: PULL_BODY })).join('\n').includes('Ruling-ref: 「his words, verbatim」 — the maintainer, where he said it, YYYY-MM-DD'));
  }

  battery('the event: which pull requests a run judges, and what an unread answer means');
  {
    const quiet = async (argv, deps) => {
      const lines = [];
      const code = await main(argv, { log: (l) => lines.push(l), error: (l) => lines.push(l), ...deps });
      return { code, text: lines.join('\n') };
    };
    t('a pull_request event names its one pull request', eventPulls({ eventName: 'pull_request', payload: { pull_request: { number: 40277 } } }).numbers, [40277]);
    const group = { merge_group: { base_sha: 'b'.repeat(40), head_sha: 'h'.repeat(40), head_ref: 'refs/heads/gh-readonly-queue/main/pr-12-abcdef1' } };
    t('⭐ a merge group names every pull request it lands: each commit subject\'s, and the head ref\'s', eventPulls({ eventName: 'merge_group', payload: group, subjects: () => ['fix(a): one (#10)', 'feat(b): two (#11)', 'fix(c): three (#12)'] }).numbers, [10, 11, 12]);
    const offQueue = { merge_group: { ...group.merge_group, head_ref: 'refs/heads/some-branch' } };
    const reading = (payload, subjects) => {
      const r = eventPulls({ eventName: 'merge_group', payload, subjects });
      return [r.numbers, typeof r.prerequisite];
    };
    t('⛔ a merge group whose commits cannot be listed is a prerequisite, and its head ref is no fallback: it names only the last pull request', reading(group, () => null), [[12], 'string']);
    t('⛔ …and so is one whose payload carries no base and head sha to list between', reading({ merge_group: { head_ref: group.merge_group.head_ref } }, () => ['fix(a): one (#10)']), [[12], 'string']);
    t('⛔ a merge group that names no pull request is a prerequisite: commits unlistable or listed, no subject names one, the head ref is no queue ref', [reading(offQueue, () => null), reading(offQueue, () => ['chore: direct work'])], [[[], 'string'], [[], 'string']]);
    t('a listed group is read from its commits when its head ref does not parse, and a listed group of one whose subject names none from its head ref', [reading(offQueue, () => ['fix(a): one (#10)', 'feat(b): two (#11)']), reading(group, () => ['chore: direct work'])], [[[10, 11], 'undefined'], [[12], 'undefined']]);
    t('a push, a schedule or no event names none', [eventPulls({ eventName: 'push', payload: {} }).numbers, eventPulls({ eventName: 'schedule', payload: null }).numbers, eventPulls({}).numbers], [[], [], []]);
    const board = boardOf({ pullsByNumber: { 40277: { number: 40277, body: PULL_BODY } }, issues: { 40245: child(['pm:dispatched'], { state: 'closed' }), 40244: topic() } });
    const noEvent = await quiet([], { env: {}, get: board.get });
    t('⭐ a run with no pull request makes no request and exits 0', [noEvent.code, board.seen.length], [EXIT_OK, 0]);
    const red = await quiet(['--pr=40277', `--repo=${REPO}`], { env: {}, get: board.get });
    t('⭐ a held pull request with no line exits 1', red.code, EXIT_HELD);
    const cleared = boardOf({ pullsByNumber: { 40277: { number: 40277, body: `${PULL_BODY}\n${RULING_LINE}\n` } }, issues: { 40245: child(), 40244: topic() } });
    t('⭐ …and exits 0 once the line is in the body as read live', (await quiet(['--pr=40277', `--repo=${REPO}`], { env: {}, get: cleared.get })).code, EXIT_OK);
    const event = await quiet([], { env: { GITHUB_EVENT_NAME: 'pull_request', GITHUB_EVENT_PATH: '/event.json', GITHUB_REPOSITORY: REPO }, readText: () => JSON.stringify({ pull_request: { number: 40277, body: 'a stale body that asks nothing' } }), get: board.get });
    t('⭐ on the event the body is read LIVE: a payload body that asks nothing does not pass a pull request that asks', event.code, EXIT_HELD);
    // A queued group landing #10 (its 速读 asks, no line) and #12 (asks nothing); the head ref names #12, the last.
    const landing = () => boardOf({ pullsByNumber: { 10: { number: 10, body: PULL_BODY }, 12: { number: 12, body: '## 维护者速读\n- 要你做什么:无\n' } }, issues: { 40245: child(['pm:dispatched'], { state: 'closed' }), 40244: topic() } });
    const onGroup = async (payload, subjects) => {
      const b = landing();
      const r = await quiet([], { env: { GITHUB_EVENT_NAME: 'merge_group', GITHUB_EVENT_PATH: '/event.json', GITHUB_REPOSITORY: REPO }, readText: () => JSON.stringify(payload), subjects, get: b.get });
      return [r.code, b.seen.length > 0];
    };
    t('⭐ a merge group whose commits are listed is judged whole: the pull request that asks holds it', await onGroup(group, () => ['feat(a): asks (#10)', 'fix(c): clean (#12)']), [EXIT_HELD, true]);
    t('⛔ the same group with its commits unlistable is exit 3 with no request made, never a pass on the one pull request its head ref names', await onGroup(group, () => null), [EXIT_PREREQUISITE, false]);
    t('⛔ …and exit 3 when the head ref does not parse either, never "names no pull request" and exit 0', await onGroup(offQueue, () => null), [EXIT_PREREQUISITE, false]);
    t('⛔ a listed group that names no pull request is exit 3 too', await onGroup(offQueue, () => ['chore: direct work']), [EXIT_PREREQUISITE, false]);
    t('a listed group whose pull requests ask nothing still exits 0, so exit 3 is not every merge group', await onGroup(group, () => ['fix(c): clean (#12)']), [EXIT_OK, true]);
    t('⛔ the real git reader answers null on a range this clone does not hold, and the run it feeds is exit 3', [groupSubjects('b'.repeat(40), 'a'.repeat(40)), await onGroup({ merge_group: { ...group.merge_group, head_sha: 'a'.repeat(40) } }, undefined)], [null, [EXIT_PREREQUISITE, false]]);
    const down = await quiet(['--pr=40277'], { env: {}, get: async () => ({ status: 503, json: null }) });
    t('⛔ a pull request that cannot be read is exit 3, never a pass', down.code, EXIT_PREREQUISITE);
    const cardDown = boardOf({ pullsByNumber: { 40277: { number: 40277, body: PULL_BODY } }, extra: { [`/repos/${REPO}/issues/40244`]: { status: 502, json: null } } });
    t('⛔ …and so is a linked card that cannot be read', (await quiet(['--pr=40277', `--repo=${REPO}`], { env: {}, get: cardDown.get })).code, EXIT_PREREQUISITE);
    const issueNumber = await quiet(['--pr=40245', `--repo=${REPO}`], { env: {}, get: board.get });
    t('a number that is no pull request is said and not judged', [issueNumber.code, issueNumber.text.includes('#40245 is not a pull request')], [EXIT_OK, true]);
    t('usage: an unknown flag, a bad number, --round with no window and --since with no --round are refused', [parseOptions(['--pull=7']).ok, parseOptions(['--pr=x']).ok, parseOptions(['--round']).ok, parseOptions(['--since=2026-12-08T00:00:00Z']).ok, parseOptions(['--round', '--since=2026-12-08T00:00:00Z', '--pr=7']).ok], [false, false, false, false, false]);
  }

  battery('the live reader: a 5xx or a dropped connection is retried on a bounded schedule, a 4xx is final');
  {
    // The real reader, driven through `main` with a fake `fetch` and a clock that only records its waits.
    // `script[path]` answers that path's first attempts in order (a number is a status, 'drop' throws); then the board.
    const live = async (argv, board, script = {}) => {
      const slept = [];
      const tries = {};
      const fetchImpl = async (url) => {
        const path = url.slice(API.length);
        tries[path] = (tries[path] ?? 0) + 1;
        const next = (script[path] ?? [])[tries[path] - 1];
        if (next === 'drop') throw new Error('socket hang up');
        const r = next === undefined ? await board.get(path) : { status: next, json: null };
        return { status: r.status, json: async () => r.json };
      };
      const lines = [];
      const code = await main(argv, { env: {}, log: (l) => lines.push(l), error: (l) => lines.push(l), fetch: fetchImpl, sleep: async (ms) => slept.push(ms) });
      return { code, slept, tries, text: lines.join('\n') };
    };
    const PULL = `/repos/${REPO}/pulls/40277`;
    const CARD = `/repos/${REPO}/issues/40244`;
    const argv = ['--pr=40277', `--repo=${REPO}`];
    const clean = () => boardOf({ pullsByNumber: { 40277: { number: 40277, body: `${PULL_BODY}\n${RULING_LINE}\n` } }, issues: { 40245: child(), 40244: topic() } });
    const held = () => boardOf({ pullsByNumber: { 40277: { number: 40277, body: PULL_BODY } }, issues: { 40245: child(['pm:dispatched'], { state: 'closed' }), 40244: topic() } });
    t('the schedule is three retries at about 2 s, 5 s and 10 s: under 20 s of waiting in all', [RETRY_WAITS_MS, RETRY_WAITS_MS.reduce((a, b) => a + b, 0) < 20000], [[2000, 5000, 10000], true]);
    const once503 = await live(argv, clean(), { [PULL]: [503] });
    t('⭐ a pull request read that answers 503 then 200 is judged on the 200 and passes, after one wait', [once503.code, once503.tries[PULL], once503.slept], [EXIT_OK, 2, [2000]]);
    t('…and the retry is said on stderr, with the status it answered', once503.text.includes(`GET ${PULL} answered HTTP 503; retry 1 of 3`));
    // #40244 is read twice on this board: as the card the body names (Part of), then as #40245's parent.
    const cardOnce = await live(argv, held(), { [CARD]: [502, 500] });
    t('⭐ a card read that answers 502, 500 then 200 is judged on the 200: the held pull request still exits 1', [cardOnce.code, cardOnce.tries[CARD], cardOnce.slept], [EXIT_HELD, 3 + 1, [2000, 5000]]);
    const always503 = await live(argv, clean(), { [PULL]: [503, 503, 503, 503] });
    t('⛔ 503 on every attempt is still exit 3 — four attempts, every wait spent, never a pass', [always503.code, always503.tries[PULL], always503.slept], [EXIT_PREREQUISITE, 4, [2000, 5000, 10000]]);
    const cardDown = await live(argv, clean(), { [CARD]: [503, 503, 503, 503] });
    t('⛔ …and so is a linked card that answers 503 on every attempt', [cardDown.code, cardDown.tries[CARD]], [EXIT_PREREQUISITE, 4]);
    const card404 = await live(argv, held(), { [CARD]: [404] });
    t('⛔ a 404 on a card is final on the first attempt: no wait, read as not on this board, exactly as before', [card404.code, card404.tries[CARD], card404.slept, card404.text.includes('#40244 (Part of) is not on')], [EXIT_HELD, 1 + 1, [], true]);
    const pull403 = await live(argv, clean(), { [PULL]: [403, 200] });
    t('⛔ a 403 on the pull request is final on the first attempt: exit 3 with no wait and no second read', [pull403.code, pull403.tries[PULL], pull403.slept], [EXIT_PREREQUISITE, 1, []]);
    const dropped = await live(argv, clean(), { [PULL]: ['drop'] });
    t('⭐ a dropped connection then a 200 is judged on the 200 and passes', [dropped.code, dropped.tries[PULL], dropped.slept, dropped.text.includes('no response (socket hang up)')], [EXIT_OK, 2, [2000], true]);
    const wrong = await live(argv, held());
    t('⛔ a readable answer that holds is not retried: one read each, exit 1', [wrong.code, wrong.tries[PULL], wrong.slept], [EXIT_HELD, 1, []]);
  }

  battery('the dispatch hold: pm:dispatched under an open ask is refused, pm:blocked is the route');
  {
    const hold = (opts, board) => dispatchAskHold({ repo: REPO, issue: 40245, card: child(), current: ['priority:p2', 'area:ai'], target: ['priority:p2', 'area:ai', 'pm:dispatched'], get: board.get, ...opts });
    const asking = boardOf({ issues: { 40244: topic() } });
    const refused = await hold({}, asking);
    t('⭐ a card whose parent topic asks, with no ruling record, is refused', [refused.asked, typeof refused.refusal], [true, 'string']);
    t('⭐ …the refusal names `pm:blocked`, the `Blocked-by:` line and the decision box as the route, and quotes the ask', ['`pm:blocked`', '`Blocked-by: #N`', '`needs-user-decision`', '请维护者在评审时确认', 'whether or not it is assigned or claimed'].filter((x) => !refused.refusal.includes(x)), []);
    const answered = boardOf({ issues: { 40244: topic() }, threads: { 40244: [RULING_COMMENT] } });
    t('⭐ once the ruling is recorded on the topic by the fleet, the same write passes', (await hold({}, answered)).refusal, null);
    const stranger = boardOf({ issues: { 40244: topic() }, threads: { 40244: [{ ...RULING_COMMENT, user: { login: 'someone-else' } }] } });
    t('⛔ a `Ruling` comment by an account the record leg does not trust answers nothing', typeof (await hold({}, stranger)).refusal, 'string');
    const boxed = boardOf({ issues: { 40244: card(40244, ['pm:epic', 'needs-user-decision'], { body: 'a topic whose body asks nothing' }) } });
    t('⭐ a parent in the decision box with no ruling holds the card even when no phrase is in its body', (await hold({}, boxed)).refusal.includes('is in the decision box'));
    const ownAsk = await dispatchAskHold({ repo: REPO, issue: 9, card: card(9, ['pm:queue'], { body: '## Proposed (needs the maintainer\'s pick of values)' }), current: ['pm:queue'], target: ['pm:dispatched'], get: boardOf().get });
    t('⭐ a card whose OWN body asks is refused too', ownAsk.refusal.includes('own body asks the maintainer'));
    const blocked = boardOf({ issues: { 40244: topic() } });
    const toBlocked = await hold({ target: ['priority:p2', 'area:ai', 'pm:blocked'] }, blocked);
    t('⭐ the legal route — `pm:blocked` — is not asked and costs no read', [toBlocked.asked, blocked.seen.length], [false, 0]);
    const already = boardOf({ issues: { 40244: topic() } });
    t('a write that leaves `pm:dispatched` where it was (a regrade) is not asked', [(await hold({ current: ['pm:dispatched'], target: ['pm:dispatched', 'priority:p1'] }, already)).asked, already.seen.length], [false, 0]);
    const folded = boardOf({ issues: { 40244: topic() } });
    t('a claim folded with a `Ruling-ref:` line passes and reads nothing', [(await hold({ foldedRuling: true }, folded)).refusal, folded.seen.length], [null, 0]);
    const unreadParent = boardOf({ extra: { [`/repos/${REPO}/issues/40244`]: { status: 500, json: null } } });
    t('⛔ a parent topic that cannot be read is a refusal, never a pass', (await hold({}, unreadParent)).refusal.includes('could not be read'));
    const unreadThread = boardOf({ issues: { 40244: topic() }, extra: { [`/repos/${REPO}/issues/40244/comments?per_page=100&page=1`]: { status: 500, json: null } } });
    t('⛔ …and so is a thread that cannot be read', (await hold({}, unreadThread)).refusal.includes('its thread could not be read'));
    const clean = boardOf({ issues: { 40244: card(40244, ['pm:epic', 'area:ai'], { body: '## 做法\n\n不预判。每一轮都边写边发。' }) } });
    const passes = await hold({}, clean);
    t('control: a card under a topic that asks nothing passes, on one read of the parent', [passes.refusal, clean.seen.length], [null, 1]);
  }

  battery('the sweep row: asks outside the decision box, their execution cards and their pull requests');
  {
    const EXCLUDED = ['tracking', 'status:parked', 'pm:seat'];
    const run = (issues, pulls, threads = {}, extra = {}) => sweepAsks({ issues, pulls, repo: REPO, excluded: EXCLUDED, get: boardOf({ threads, extra }).get });
    const pullRow = (body) => ({ number: 40277, pull_request: {}, state: 'open', body });
    const found = await run([topic(), child(['pm:dispatched', 'area:ai'])], []);
    t('⭐ a topic that asks outside the box is listed with the phrase it fired and the execution cards under it', [found.cards.map((c) => [c.issue.number, c.phrases.map((p) => p.id), c.children.map((x) => x.number)])], [[[40244, ['zh-please-confirm'], [40245]]]]);
    t('⭐ the same topic in the decision box is not listed: the ask is where it belongs', (await run([topic({ labels: [{ name: 'pm:epic' }, { name: 'needs-user-decision' }] })], [])).cards, []);
    t('⭐ …nor once a ruling is recorded on it, as a comment or as a body `Ruled:` line', [(await run([topic()], [], { 40244: [RULING_COMMENT] })).cards, (await run([topic({ body: `${TOPIC_BODY}\n\nRuled: 7511929181 · 2026-12-08T09:10Z · A` })], [])).cards], [[], []]);
    t('the sweep\'s exclusions apply: a seat post or a tracking card that asks is not listed', (await run([topic({ labels: [{ name: 'pm:seat' }] }), card(8, ['tracking'], { body: '需要你选一条路。' })], [])).cards, []);
    const unread = await run([topic()], [], {}, { [`/repos/${REPO}/issues/40244/comments?per_page=100&page=1`]: { status: 500, json: null } });
    t('⛔ a thread that cannot be read leaves the card listed and names it unread', [unread.cards.length, unread.unread], [1, [40244]]);
    const asking = await run([topic(), child()], [pullRow(PULL_BODY)], { 40244: [RULING_COMMENT] });
    t('⭐ an open pull request whose 速读 asks, with no line, is listed with the cards it names', asking.pulls.map((p) => [p.pull.number, p.cards.map((c) => c.number)]), [[40277, [40244, 40245]]]);
    t('…not once its body carries the line', (await run([topic(), child()], [pullRow(`${PULL_BODY}\n${RULING_LINE}\n`)])).pulls, []);
    t('…and not while the card it names, or that card\'s parent, is in the decision box', (await run([topic({ labels: [{ name: 'needs-user-decision' }] }), child()], [pullRow(PULL_BODY)])).pulls, []);
    t('control: a board that asks nothing lists nothing', [(await run([card(1, ['pm:queue'], { body: 'A defect with a repro.' })], [pullRow('Fixes #1\n\n## 维护者速读\n- 要你做什么:无。\n')])), ASK_ROW.includes('outside the decision box')], [{ cards: [], pulls: [], unread: [] }, true]);
  }

  battery('the round line: decisions without a record, zero or the list');
  {
    const SINCE = Date.parse('2026-12-08T00:00:00Z');
    const events = (rows) => ({ [`/repos/${REPO}/issues/events?per_page=100&page=1`]: { status: 200, json: rows } });
    const pullsPage = (rows) => ({ [`/repos/${REPO}/pulls?state=closed&sort=updated&direction=desc&per_page=100&page=1`]: { status: 200, json: rows } });
    const mergedPull = { number: 40277, body: PULL_BODY, merged_at: '2026-12-08T03:11:52Z', updated_at: '2026-12-08T03:12:00Z', user: { login: 'os-example' } };
    const round = (board) => roundMisses({ get: board.get, repo: REPO, sinceMs: SINCE });
    const empty = await round(boardOf({ extra: { ...events([]), ...pullsPage([]) } }));
    t('⭐ a window with nothing in it reads zero, complete', [renderRoundLine(empty), empty.complete], ['decisions without a record: 0', true]);
    const merged = await round(boardOf({ issues: { 40245: child(['pm:dispatched'], { state: 'closed' }), 40244: topic() }, extra: { ...events([]), ...pullsPage([mergedPull]) } }));
    t('⭐ a held pull request merged with no ruling record on the card that asks is listed, naming who to knock', renderRoundLine(merged), 'decisions without a record: 1 — #40244 (its execution pull request #40277 merged at 2026-12-08T03:11Z with no ruling record on the card; knock os-example (the card carries no seat signature))');
    const SEAT_LINE = 'repo:objectstack@os-example · os-example · session_01ExampleExampleExample00';
    const signed = (id, at, text) => ({ id, created_at: at, user: { login: 'objectstack-fleet[bot]', type: 'Bot' }, body: `${SEAT_LINE}\n\n${text}` });
    const heldBy = await round(boardOf({ issues: { 40245: child(['pm:dispatched'], { state: 'closed' }), 40244: topic() }, threads: { 40244: [signed(1, '2026-12-08T01:00:00Z', 'Decision analysis posted.')] }, extra: { ...events([]), ...pullsPage([mergedPull]) } }));
    t('⭐ the knock names the seat that signed the card\'s thread, never the relay account that made the move', [heldBy.misses.map((m) => m.who), threadHolder({ body: `${SEAT_LINE}\n\nA card.` }, []), threadHolder({ body: 'A card.' }, [])], [['repo:objectstack@os-example'], 'repo:objectstack@os-example', null]);
    const offShape = await round(boardOf({ issues: { 40245: child(['pm:dispatched'], { state: 'closed' }), 40244: topic() }, threads: { 40244: [signed(2, '2026-12-08T02:00:00Z', 'Answered: A — build the card as written.')] }, extra: { ...events([]), ...pullsPage([mergedPull]) } }));
    t('⛔ a ruling comment that opens in no shape of the shared list is still listed (no looser reader here), and the shape to re-post in is printed', [offShape.misses.map((m) => m.card), ['`Ruling:`', '`Ruled: COMMENT_ID …`'].filter((x) => !ROUND_RECORD_SHAPE.includes(x))], [[40244], []]);
    const recorded = await round(boardOf({ issues: { 40245: child(), 40244: topic() }, threads: { 40244: [RULING_COMMENT] }, extra: { ...events([]), ...pullsPage([mergedPull]) } }));
    t('…and is not once the ruling is recorded on that card', renderRoundLine(recorded), 'decisions without a record: 0');
    const unlabeled = { event: 'unlabeled', label: { name: 'needs-user-decision' }, created_at: '2026-12-08T05:00:00Z', actor: { login: 'os-example' }, issue: { number: 50 } };
    const leftBox = await round(boardOf({ issues: { 50: card(50, ['pm:queue'], { body: 'A decision card.' }) }, extra: { ...events([unlabeled]), ...pullsPage([]) } }));
    t('⭐ a card that left the decision box with no ruling record is listed', renderRoundLine(leftBox), 'decisions without a record: 1 — #50 (left the decision box at 2026-12-08T05:00Z with no ruling record; knock os-example (the card carries no seat signature))');
    const ruled = await round(boardOf({ issues: { 50: card(50, ['pm:queue'], { body: 'A decision card.\n\nRuled: 7511929181 · 2026-12-08T04:59Z · A' }) }, extra: { ...events([unlabeled]), ...pullsPage([]) } }));
    t('…and is not when it left with one, or went back into the box', [renderRoundLine(ruled), renderRoundLine(await round(boardOf({ issues: { 50: card(50, ['needs-user-decision']) }, extra: { ...events([unlabeled]), ...pullsPage([]) } })))], ['decisions without a record: 0', 'decisions without a record: 0']);
    const old = await round(boardOf({ issues: { 50: card(50, ['pm:queue']) }, extra: { ...events([{ ...unlabeled, created_at: '2026-12-07T23:00:00Z' }]), ...pullsPage([{ ...mergedPull, merged_at: '2026-12-07T22:00:00Z', updated_at: '2026-12-08T01:00:00Z' }]) } }));
    t('an event or a merge before the window is not this round\'s', renderRoundLine(old), 'decisions without a record: 0');
    const refused = await round(boardOf({ extra: { [`/repos/${REPO}/issues/events?per_page=100&page=1`]: { status: 403, json: null } } }));
    t('⛔ a refused listing is a prerequisite, never a zero', typeof refused.prerequisite, 'string');
    const full = Array.from({ length: 100 }, () => ({ event: 'labeled', label: { name: 'x' }, created_at: '2026-12-08T05:00:00Z', issue: { number: 1 } }));
    const ceiling = await round({ get: async (p) => (p.includes('/issues/events') ? { status: 200, json: full } : { status: 200, json: [] }) });
    t('⛔ a walk that fills every page inside the window is INCOMPLETE, and the line says it is not zero', [ceiling.complete, renderRoundLine(ceiling).includes('INCOMPLETE'), renderRoundLine(ceiling).includes('Not zero')], [false, true, true]);
  }

  battery('the replay: the topic, its execution card and its pull request, as fixtures');
  {
    const board = (threads = {}, pullBody = PULL_BODY) => boardOf({ issues: { 40244: topic(), 40245: child() }, pullsByNumber: { 40277: { number: 40277, body: pullBody } }, threads });
    t('⭐ first touch: the topic\'s own sentence fires the roster', ids(TOPIC_BODY), ['zh-please-confirm']);
    const swept = await sweepAsks({ issues: [topic(), child()], pulls: [{ number: 40277, pull_request: {}, state: 'open', body: PULL_BODY }], repo: REPO, excluded: [], get: board().get });
    t('⭐ first touch: the sweep row lists the topic, the card under it and the pull request', [swept.cards.map((c) => c.issue.number), swept.cards[0].children.map((c) => c.number), swept.pulls.map((p) => p.pull.number)], [[40244], [40245], [40277]]);
    const write = (target, b) => dispatchAskHold({ repo: REPO, issue: 40245, card: child(), current: ['priority:p2', 'area:ai'], target, get: b.get });
    t('⭐ dispatch: `pm:dispatched` on the execution card is refused…', typeof (await write(['priority:p2', 'area:ai', 'pm:dispatched'], board())).refusal, 'string');
    t('⭐ …in favour of `pm:blocked`, which is not held', (await write(['priority:p2', 'area:ai', 'pm:blocked'], board())).asked, false);
    const before = await judgePull({ get: board().get, repo: REPO, number: 40277 });
    t('⭐ merge: the pull request\'s check fails while its body has no `Ruling-ref:` line', [before.verdict.ok, before.verdict.held.length, before.verdict.ruling.state], [false, 1, 'missing']);
    const after = await judgePull({ get: board({}, `${PULL_BODY}\n${RULING_LINE}\n`).get, repo: REPO, number: 40277 });
    t('⭐ …and passes once the line is present', [after.verdict.ok, after.verdict.ruling.state], [true, 'read']);
    t('the execution card\'s own body asks nothing: the hold reaches it through its parent', [ids(CARD_BODY), parentNumberOf(child(), REPO)], [[], 40244]);
    t('after the ruling is recorded on the topic, the dispatch write passes', (await write(['priority:p2', 'area:ai', 'pm:dispatched'], board({ 40244: [RULING_COMMENT] }))).refusal, null);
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
    console.error(`✗ check-pr-ruling-ref self-test: ${failed.length} of ${cases.length} case(s) failed${floor.length ? `, ${floor.length} floor breach(es)` : ''}.`);
    selfTestReachedVerdict = true;
    return 1;
  }
  console.log(`✓ check-pr-ruling-ref self-test: ${cases.length} cases pass across ${declared.length} batteries — offline, no network.`);
  selfTestReachedVerdict = true;
  return 0;
}

if (isEntrypoint(import.meta.url)) {
  const argv = process.argv.slice(2);
  if (argv.includes('--self-test')) {
    selfTest().then((code) => {
      if (!selfTestReachedVerdict) {
        console.error('\n✗ check-pr-ruling-ref self-test: selfTest() returned without reaching its verdict, so no success line was\nprinted. Exiting 0 here would report a self-test that never finished as one that passed.\n');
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
