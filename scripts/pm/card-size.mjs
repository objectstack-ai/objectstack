#!/usr/bin/env node
// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * card-size — the human-merge line counted PER CARD: the total of every pull
 * request that names a card, the epic/tracker exemption, and the siblings that
 * landed before the card crossed the line.
 *
 *   node scripts/pm/card-size.mjs --self-test      # offline, no network
 *
 * ## The rule this module reads
 *
 * The 3,000-line human-review line (`HUMAN_MERGE_LINE_THRESHOLD`, declared once
 * in `check-governed-merges.mjs`) is counted per card, across every pull request
 * the card produces: a card whose pull requests total more than the line makes
 * EVERY one of them land the way a Tier H pull does — two 2,000-line pulls on one
 * card are both over the line (`references/landing-operations.md`). The
 * maintainer's ruling 7303003476 on objectstack#38296 settled what "the card's
 * pull requests" means (the card's option B, plus row 7239077861):
 *
 *   - every pull request that NAMES the card counts, open or merged;
 *   - a closed, unmerged pull request does not count;
 *   - an epic or tracker card does not accumulate;
 *   - a sibling that merged before the card crossed the line is LISTED for the
 *     maintainer's after-the-fact look in the later pull request's hand-off —
 *     no revert, no block.
 *
 * Two readings are the seat's, not the ruling's, and the PR that built them
 * states both for the maintainer to confirm or strike:
 *
 *   - NAMES is the relation `record-recognisers.mjs`'s `namedCardNumbers` reads
 *     (a closing keyword, `Part of`, `Refs`, the protocol dev-branch name). It is
 *     handed in as `namesCard`, never parsed here: one parser, and this module
 *     imports nothing from the guard family, so no import cycle reaches it.
 *   - the EXEMPTION reads only a `CARD_EXEMPT_LABELS` label whose latest
 *     `labeled` event is at or before the first counted pull request opened, so
 *     relabelling a card as a tracker once its pull requests exist cannot take
 *     its total off the line.
 *
 * ## Where the siblings come from, and what that cannot see
 *
 * A card's siblings are the same-repository pull requests its timeline lists as
 * `cross-referenced` — GitHub writes that event when a pull request's body
 * mentions the card — each read by its own GET and kept only when it names the
 * card. The pull request under test is always counted, whatever the timeline
 * says. ⛔ What this cannot see: a sibling whose body never mentions the card
 * (named by its branch alone) and a pull request in another repository. Both
 * are stated, never guessed.
 *
 * ## Fail closed
 *
 * Every read is injected. A read that throws, a truncated timeline (the guard's
 * timeline reader throws on one), or a sibling whose GET does not answer makes
 * the whole reading `measured: false` with the reason — ⛔ never a smaller total,
 * which would read as under the line. Each caller turns that into its own
 * refusal.
 */

import { readFileSync } from 'node:fs';
import process from 'node:process';
import { isEntrypoint } from '../invoked-as.mjs';

/** The labels that make a card a parent of work (an epic or tracker), exempt from accumulating. ⛔ A mirror of `card-pick.mjs`'s `PARENT_LABELS`, pinned equal by the self-test (that file's import graph reaches back here, so it is read as text). */
export const CARD_EXEMPT_LABELS = Object.freeze(['pm:epic', 'tracking']);

/** The citation every card reading carries. */
export const CARD_SIZE_RULING = 'ruling 7303003476: per card, the open and merged pulls naming it; epic/tracker cards exempt';

/** How many cross-referenced pulls one card reading reads before it refuses rather than answer on a subset. */
export const CARD_SIBLING_CAP = 60;

/**
 * The fields of a REST pull row this module reads, as one plain object — `body` and `head.ref` kept in the REST
 * shape so `namesCard` (the recognisers' `namedCards`) reads it as it reads a pull row. Pure; never throws.
 */
export function cardPullView(row) {
  const r = row && typeof row === 'object' ? row : {};
  const int = (v) => (Number.isInteger(v) && v >= 0 ? v : null);
  return {
    number: Number.isInteger(r.number) ? r.number : null,
    state: typeof r.state === 'string' ? r.state : null,
    mergedAt: typeof r.merged_at === 'string' && r.merged_at !== '' ? r.merged_at : null,
    createdAt: typeof r.created_at === 'string' && r.created_at !== '' ? r.created_at : null,
    additions: int(r.additions),
    deletions: int(r.deletions),
    body: typeof r.body === 'string' ? r.body : '',
    head: { ref: typeof r.head?.ref === 'string' ? r.head.ref : null },
  };
}

/** The same-repository pull numbers a card's timeline lists as `cross-referenced`, ascending, deduplicated. Pure. */
export function crossReferencedPulls(timeline, slug) {
  const want = String(slug ?? '').toLowerCase();
  const found = new Set();
  for (const ev of Array.isArray(timeline) ? timeline : []) {
    if (ev?.event !== 'cross-referenced') continue;
    const issue = ev?.source?.issue;
    if (!issue || !issue.pull_request || !Number.isInteger(issue.number)) continue;
    const repo = String(issue.repository?.full_name ?? '').toLowerCase();
    if (repo !== want) continue;
    found.add(issue.number);
  }
  return [...found].sort((a, b) => a - b);
}

/**
 * The exemption, off the card's timeline. Pure. A `CARD_EXEMPT_LABELS` label the card carries NOW (the
 * labeled/unlabeled events replayed in order) exempts it only when the `labeled` event that put it there is at or
 * before `firstCountedAt`. No counted pull yet (`firstCountedAt` null) ⇒ a carried label exempts.
 * `{ exempt, label, labelledAt, reason }`.
 */
export function cardExemption(timeline, firstCountedAt) {
  const current = new Map(); // label → the created_at of the labeled event that put it there
  for (const ev of Array.isArray(timeline) ? timeline : []) {
    const name = ev?.label?.name;
    if (typeof name !== 'string' || !CARD_EXEMPT_LABELS.includes(name)) continue;
    if (ev.event === 'labeled') current.set(name, typeof ev.created_at === 'string' ? ev.created_at : null);
    else if (ev.event === 'unlabeled') current.delete(name);
  }
  if (current.size === 0) return { exempt: false, label: null, labelledAt: null, reason: `carries no ${CARD_EXEMPT_LABELS.map((l) => `\`${l}\``).join(' or ')} label` };
  const first = firstCountedAt ? Date.parse(firstCountedAt) : null;
  for (const [label, at] of current) {
    const t = at ? Date.parse(at) : NaN;
    if (Number.isFinite(t) && (first === null || t <= first)) {
      return { exempt: true, label, labelledAt: at, reason: `\`${label}\` since ${at}${firstCountedAt ? `, before its first pull opened (${firstCountedAt})` : ', and no pull counts yet'}` };
    }
  }
  const [label, at] = [...current][0];
  return {
    exempt: false,
    label,
    labelledAt: at,
    reason: `\`${label}\` was put on at ${at ?? 'an unreadable time'}, after its first pull opened (${firstCountedAt}) — a label added once the pulls exist exempts nothing`,
  };
}

/**
 * ONE card's total, judged. Pure. `views` are `cardPullView`s of every pull read for the card (the pull under test
 * included, by `self`); `namesCard(view, card)` is the naming relation. A pull counts when it names the card and is
 * open or merged; each other read pull is listed in `excluded` with its reason.
 *
 * `crossedAt` is when the card went over the line: the counted pulls walked in the order they OPENED, the opening of
 * the one that took the running total past `threshold`. ⚠️ Each pull counts at its size NOW — a pull that grew after
 * it opened is placed at its opening. `landedBeforeCrossing` are the merged siblings (never `self`) that merged
 * before `crossedAt`: the pulls row 7239077861 lists for the maintainer's after-the-fact look.
 */
export function cardTotalVerdict({ card, views, self = null, namesCard, threshold, exemptionOf = cardExemption, timeline = [] }) {
  if (!Number.isInteger(threshold) || threshold < 0) throw new TypeError('cardTotalVerdict: a numeric threshold is required');
  if (typeof namesCard !== 'function') throw new TypeError('cardTotalVerdict: a namesCard relation is required');
  const counted = [];
  const excluded = [];
  for (const v of views) {
    const isSelf = self !== null && v.number === self;
    if (!isSelf && !namesCard(v, card)) { excluded.push({ number: v.number, why: 'mentions the card without naming it' }); continue; }
    if (v.state !== 'open' && v.mergedAt === null) { excluded.push({ number: v.number, why: 'closed without merging' }); continue; }
    if (v.additions === null || v.deletions === null) return { card, measured: false, reason: `pull #${v.number} carries no additions/deletions pair, so the card total cannot be read` };
    counted.push({ number: v.number, state: v.mergedAt ? 'merged' : 'open', mergedAt: v.mergedAt, createdAt: v.createdAt, changedLines: v.additions + v.deletions, self: isSelf });
  }
  counted.sort((a, b) => (Date.parse(a.createdAt ?? '') || 0) - (Date.parse(b.createdAt ?? '') || 0) || a.number - b.number);
  const total = counted.reduce((s, p) => s + p.changedLines, 0);
  let running = 0;
  let crossedAt = null;
  for (const p of counted) {
    running += p.changedLines;
    if (running > threshold) { crossedAt = p.createdAt; break; }
  }
  const exemption = exemptionOf(timeline, counted[0]?.createdAt ?? null);
  const crossed = crossedAt === null ? null : Date.parse(crossedAt);
  const landedBeforeCrossing = exemption.exempt || crossedAt === null
    ? []
    : counted.filter((p) => !p.self && p.mergedAt !== null && Date.parse(p.mergedAt) < crossed).map((p) => ({ number: p.number, mergedAt: p.mergedAt, changedLines: p.changedLines }));
  return {
    card,
    measured: true,
    total,
    threshold,
    exceeds: !exemption.exempt && total > threshold,
    exempt: exemption.exempt,
    exemption,
    counted,
    excluded,
    crossedAt: exemption.exempt ? null : crossedAt,
    landedBeforeCrossing,
  };
}

/**
 * The per-card reading for one pull request: every card it names, each read and judged. Async; never throws.
 * `self` is the pull's own `cardPullView` (its number set); `named` the cards it names (the recognisers'
 * `namedCards`); `fetchTimeline(card)` the card's whole timeline (throws when it cannot read all of it);
 * `fetchPullView(n)` a sibling's `cardPullView`. Answers
 * `{ measured: true, cards, exceeds, over, apiCalls }` — `over` the cards over the line — or
 * `{ measured: false, reason, apiCalls }`.
 */
export async function readCardSize({ self, named, slug, threshold, namesCard, fetchTimeline, fetchPullView, siblingCap = CARD_SIBLING_CAP }) {
  let apiCalls = 0;
  const unread = (reason) => ({ measured: false, reason, apiCalls });
  if (!self || !Number.isInteger(self.number)) return unread('the pull request itself could not be read, so the cards it names are unknown');
  if (!Array.isArray(named)) return unread('the cards this pull names could not be read (the naming relation did not load)');
  if (typeof fetchTimeline !== 'function' || typeof fetchPullView !== 'function') return unread('no card timeline or pull reader was supplied, so no card total was read');
  const cards = [];
  for (const card of named) {
    let timeline;
    try {
      apiCalls += 1;
      timeline = await fetchTimeline(card);
    } catch (error) {
      return unread(`card #${card}'s timeline could not be read whole (${String(error?.message ?? error).split('\n')[0]})`);
    }
    if (!Array.isArray(timeline)) return unread(`card #${card}'s timeline answered no list`);
    const siblings = crossReferencedPulls(timeline, slug).filter((n) => n !== self.number);
    if (siblings.length > siblingCap) return unread(`card #${card} is cross-referenced by ${siblings.length} pulls, over the ${siblingCap} this reading reads — it refuses rather than total a subset`);
    const views = [self];
    for (const n of siblings) {
      try {
        apiCalls += 1;
        const v = await fetchPullView(n);
        if (!v || !Number.isInteger(v.number)) return unread(`pull #${n}, cross-referenced by card #${card}, answered no readable pull`);
        views.push(v);
      } catch (error) {
        return unread(`pull #${n}, cross-referenced by card #${card}, could not be read (${String(error?.message ?? error).split('\n')[0]})`);
      }
    }
    const verdict = cardTotalVerdict({ card, views, self: self.number, namesCard, threshold, timeline });
    if (!verdict.measured) return unread(verdict.reason);
    cards.push(verdict);
  }
  const over = cards.filter((c) => c.exceeds);
  return { measured: true, cards, exceeds: over.length > 0, over: over.map((c) => c.card), apiCalls };
}

/**
 * The words for a card reading, one line per fact, each indented for a size block. Pure. `null` (no reading handed
 * in) says NOT MEASURED and where it is read; an unread reading says why.
 */
export function renderCardLines(reading, { notMeasuredWhy = null } = {}) {
  if (reading === null || reading === undefined) {
    return [
      `  ⚠️  card total: NOT MEASURED${notMeasuredWhy ? ` — ${notMeasuredWhy}` : ''}. The line is counted per card (${CARD_SIZE_RULING}):`,
      '      a pull under the line is still over it when the open and merged pulls naming its card total more;',
      '      `check-governed-merges.mjs --pr <n>` reads that total.',
    ];
  }
  if (reading.measured !== true) return [`  ⛔  card total: UNREADABLE — ${reading.reason}. An unread total is never a total under the line.`];
  if (reading.cards.length === 0) return ['  card total: this pull names no card, so the per-card count adds nothing to its own size.'];
  const lines = [];
  for (const c of reading.cards) {
    const list = c.counted.map((p) => `#${p.number} ${p.self ? 'this pull' : p.state} ${p.changedLines}`).join(', ');
    const head = `card #${c.card}: ${c.total} changed line(s) across ${c.counted.length} pull(s) (${list})`;
    if (c.exempt) lines.push(`  card total: ${head} — EXEMPT, an epic/tracker card does not accumulate: ${c.exemption.reason}.`);
    else if (c.exceeds) lines.push(`  ⛔  card total: ${head} > ${c.threshold} — OVER the line BY THE CARD (${CARD_SIZE_RULING}).`);
    else lines.push(`  card total: ${head} ≤ ${c.threshold} — under the line.`);
    if (c.landedBeforeCrossing.length > 0) {
      lines.push(
        `      landed before the card crossed (${c.crossedAt}): ${c.landedBeforeCrossing.map((p) => `#${p.number} (merged ${p.mergedAt}, ${p.changedLines} lines)`).join(', ')}`,
        "      — listed for the maintainer's after-the-fact look in this pull's hand-off; no revert, no block.",
      );
    }
  }
  return lines;
}

// ── self-test ───────────────────────────────────────────────────────────────

let selfTestReachedVerdict = false;

const SELF_TEST_BATTERIES = Object.freeze({
  'the mirror: CARD_EXEMPT_LABELS equals card-pick PARENT_LABELS': 1,
  'cardPullView reads the REST row and nothing else': 3,
  'crossReferencedPulls: same-repository pulls only': 4,
  'cardExemption: a label that predates the first pull exempts, a later one does not': 6,
  '⭐ the split case: two 2,000-line pulls on one card are over the line in both': 3,
  'counting: open and merged count, closed-unmerged and mere mentions do not': 4,
  'the crossing and the siblings landed before it': 4,
  'readCardSize fails closed on every unread input': 6,
  'renderCardLines: every reading says what it read': 5,
});
const SELF_TEST_BATTERY_FLOOR = 9;

async function selfTest() {
  const counts = new Map();
  const failures = [];
  const t = (battery, name, ok, detail = '') => {
    counts.set(battery, (counts.get(battery) ?? 0) + 1);
    if (!ok) failures.push(`${battery} — ${name}${detail ? `: ${detail}` : ''}`);
  };
  const SLUG = 'objectstack-ai/objectstack';
  const LINE = 3000;
  const names = (v, card) => new RegExp(`(?:Fixes|Part of|Refs)\\s+#${card}\\b`).test(v.body) || v.head?.ref?.startsWith(`claude/issue-${card}-`);
  const pull = (number, { state = 'open', merged = null, created = '2026-11-01T00:00:00Z', add = 0, del = 0, body = '' } = {}) =>
    cardPullView({ number, state, merged_at: merged, created_at: created, additions: add, deletions: del, body, head: { ref: 'x' } });
  const xref = (n, repo = SLUG, pr = true) => ({ event: 'cross-referenced', source: { issue: { number: n, pull_request: pr ? {} : undefined, repository: { full_name: repo } } } });
  const lab = (name, at, event = 'labeled') => ({ event, label: { name }, created_at: at });

  let B = 'the mirror: CARD_EXEMPT_LABELS equals card-pick PARENT_LABELS';
  // Read as TEXT, never imported: card-pick's graph reaches `check-governed-merges.mjs`, which imports this file, and
  // an import from inside this self-test's top-level await deadlocks on that cycle (measured).
  try {
    const text = readFileSync(new URL('./card-pick.mjs', import.meta.url), 'utf8');
    const m = text.match(/export const PARENT_LABELS = Object\.freeze\((\[[^\]]*\])\);/);
    const theirs = m ? JSON.parse(m[1].replace(/'/g, '"')) : null;
    t(B, 'equal, in order', JSON.stringify(theirs) === JSON.stringify(CARD_EXEMPT_LABELS), JSON.stringify(theirs));
  } catch (error) {
    t(B, 'card-pick.mjs reads', false, String(error?.message ?? error));
  }

  B = 'cardPullView reads the REST row and nothing else';
  const v = cardPullView({ number: 7, state: 'closed', merged_at: '2026-11-02T00:00:00Z', created_at: '2026-11-01T00:00:00Z', additions: 10, deletions: 2, body: 'Fixes #5', head: { ref: 'claude/issue-5-x' } });
  t(B, 'the fields', v.number === 7 && v.mergedAt === '2026-11-02T00:00:00Z' && v.additions === 10 && v.head.ref === 'claude/issue-5-x', JSON.stringify(v));
  t(B, '⛔ a missing pair is null, never zero', cardPullView({ number: 1 }).additions === null && cardPullView({ number: 1, additions: -1 }).additions === null);
  t(B, 'a non-object row reads as empty', cardPullView(null).number === null && cardPullView(null).body === '');

  B = 'crossReferencedPulls: same-repository pulls only';
  t(B, 'pulls, deduplicated and ascending', JSON.stringify(crossReferencedPulls([xref(9), xref(3), xref(9)], SLUG)) === '[3,9]');
  t(B, '⛔ an issue cross-reference is no pull', crossReferencedPulls([xref(4, SLUG, false)], SLUG).length === 0);
  t(B, '⛔ another repository is not this card\'s', crossReferencedPulls([xref(4, 'objectstack-ai/hotcrm')], SLUG).length === 0);
  t(B, 'the slug matches case-insensitively, other events are ignored', JSON.stringify(crossReferencedPulls([xref(4, 'ObjectStack-AI/ObjectStack'), lab('x', 'y')], SLUG)) === '[4]');

  B = 'cardExemption: a label that predates the first pull exempts, a later one does not';
  const FIRST = '2026-11-10T00:00:00Z';
  t(B, 'tracking before the first pull ⇒ exempt', cardExemption([lab('tracking', '2026-11-01T00:00:00Z')], FIRST).exempt === true);
  t(B, 'pm:epic at the same instant ⇒ exempt', cardExemption([lab('pm:epic', FIRST)], FIRST).exempt === true);
  t(B, '⛔ tracking added after the first pull ⇒ NOT exempt, and the reason says so', (() => { const e = cardExemption([lab('tracking', '2026-11-11T00:00:00Z')], FIRST); return e.exempt === false && /after its first pull/.test(e.reason); })());
  t(B, '⛔ a removed label exempts nothing', cardExemption([lab('tracking', '2026-11-01T00:00:00Z'), lab('tracking', '2026-11-02T00:00:00Z', 'unlabeled')], FIRST).exempt === false);
  t(B, '⛔ removed and re-added after the first pull ⇒ the latest labeled event decides: NOT exempt', cardExemption([lab('tracking', '2026-11-01T00:00:00Z'), lab('tracking', '2026-11-05T00:00:00Z', 'unlabeled'), lab('tracking', '2026-11-12T00:00:00Z')], FIRST).exempt === false);
  t(B, 'any other label exempts nothing', cardExemption([lab('priority:p1', '2026-11-01T00:00:00Z')], FIRST).exempt === false);

  B = '⭐ the split case: two 2,000-line pulls on one card are over the line in both';
  const A = pull(101, { add: 2000, body: 'Part of #50', created: '2026-11-01T00:00:00Z' });
  const Bp = pull(102, { add: 2000, body: 'Fixes #50', created: '2026-11-02T00:00:00Z' });
  const fromA = cardTotalVerdict({ card: 50, views: [A, Bp], self: 101, namesCard: names, threshold: LINE });
  const fromB = cardTotalVerdict({ card: 50, views: [Bp, A], self: 102, namesCard: names, threshold: LINE });
  t(B, 'read from the first pull: over', fromA.exceeds === true && fromA.total === 4000, JSON.stringify(fromA));
  t(B, 'read from the second pull: over', fromB.exceeds === true && fromB.total === 4000);
  t(B, 'control: one 2,000-line pull alone is under', cardTotalVerdict({ card: 50, views: [A], self: 101, namesCard: names, threshold: LINE }).exceeds === false);

  B = 'counting: open and merged count, closed-unmerged and mere mentions do not';
  const merged = pull(103, { state: 'closed', merged: '2026-11-03T00:00:00Z', add: 1500, body: 'Part of #50' });
  const closed = pull(104, { state: 'closed', add: 5000, body: 'Fixes #50' });
  const mention = pull(105, { add: 5000, body: 'see #50 for context' });
  const mixed = cardTotalVerdict({ card: 50, views: [A, merged, closed, mention], self: 101, namesCard: names, threshold: LINE });
  t(B, 'a merged sibling counts', mixed.counted.some((p) => p.number === 103 && p.state === 'merged') && mixed.total === 3500 && mixed.exceeds === true, JSON.stringify(mixed.counted));
  t(B, '⛔ a closed, unmerged sibling does not', mixed.excluded.some((e) => e.number === 104 && /closed without merging/.test(e.why)));
  t(B, '⛔ a mention in prose is no naming', mixed.excluded.some((e) => e.number === 105 && /without naming/.test(e.why)));
  t(B, '⛔ a counted pull with no size pair is UNREADABLE, never zero', cardTotalVerdict({ card: 50, views: [cardPullView({ number: 9, state: 'open', body: 'Fixes #50' })], self: 9, namesCard: names, threshold: LINE }).measured === false);

  B = 'the crossing and the siblings landed before it';
  const early = pull(110, { state: 'closed', merged: '2026-11-02T00:00:00Z', add: 2000, body: 'Part of #50', created: '2026-11-01T00:00:00Z' });
  const late = pull(111, { add: 1500, body: 'Fixes #50', created: '2026-11-05T00:00:00Z' });
  const inc = cardTotalVerdict({ card: 50, views: [late, early], self: 111, namesCard: names, threshold: LINE });
  t(B, 'the card crossed when the later pull opened', inc.crossedAt === '2026-11-05T00:00:00Z');
  t(B, '⭐ the earlier merged sibling is listed for the after-the-fact look', inc.landedBeforeCrossing.length === 1 && inc.landedBeforeCrossing[0].number === 110, JSON.stringify(inc.landedBeforeCrossing));
  t(B, 'a sibling merged after the crossing is not listed (it met the line itself)', cardTotalVerdict({ card: 50, views: [late, early, pull(112, { state: 'closed', merged: '2026-11-06T00:00:00Z', add: 10, body: 'Part of #50', created: '2026-11-04T00:00:00Z' })], self: 111, namesCard: names, threshold: LINE }).landedBeforeCrossing.every((p) => p.number !== 112));
  t(B, '⛔ an exempt card lists nothing and is never over', (() => { const r = cardTotalVerdict({ card: 50, views: [late, early], self: 111, namesCard: names, threshold: LINE, timeline: [lab('tracking', '2026-10-01T00:00:00Z')] }); return r.exempt && !r.exceeds && r.landedBeforeCrossing.length === 0; })());

  B = 'readCardSize fails closed on every unread input';
  const self = pull(201, { add: 2000, body: 'Fixes #60' });
  const sib = pull(202, { add: 2000, body: 'Part of #60' });
  const tl = async () => [xref(202), xref(201)];
  const pv = async (n) => (n === 202 ? sib : null);
  const ok = await readCardSize({ self, named: [60], slug: SLUG, threshold: LINE, namesCard: names, fetchTimeline: tl, fetchPullView: pv });
  t(B, 'a readable card is read and judged over', ok.measured === true && ok.exceeds === true && JSON.stringify(ok.over) === '[60]' && ok.apiCalls === 2, JSON.stringify(ok));
  t(B, '⛔ a timeline that throws is UNREADABLE', (await readCardSize({ self, named: [60], slug: SLUG, threshold: LINE, namesCard: names, fetchTimeline: async () => { throw new Error('more than 1000 events'); }, fetchPullView: pv })).measured === false);
  t(B, '⛔ a sibling that throws is UNREADABLE', (await readCardSize({ self, named: [60], slug: SLUG, threshold: LINE, namesCard: names, fetchTimeline: tl, fetchPullView: async () => { throw new Error('HTTP 502'); } })).measured === false);
  t(B, '⛔ no naming relation is UNREADABLE, never "names no card"', (await readCardSize({ self, named: null, slug: SLUG, threshold: LINE, namesCard: names, fetchTimeline: tl, fetchPullView: pv })).measured === false);
  t(B, '⛔ over the sibling cap refuses rather than total a subset', (await readCardSize({ self, named: [60], slug: SLUG, threshold: LINE, namesCard: names, fetchTimeline: tl, fetchPullView: pv, siblingCap: 0 })).measured === false);
  t(B, 'a pull naming no card is measured, with nothing to add', (await readCardSize({ self, named: [], slug: SLUG, threshold: LINE, namesCard: names, fetchTimeline: tl, fetchPullView: pv })).exceeds === false);

  B = 'renderCardLines: every reading says what it read';
  t(B, 'no reading says NOT MEASURED and names --pr', renderCardLines(null).join('\n').includes('NOT MEASURED') && renderCardLines(null).join('\n').includes('--pr'));
  t(B, 'an unread reading says UNREADABLE', renderCardLines({ measured: false, reason: 'r' }).join('\n').includes('UNREADABLE'));
  t(B, 'an over card says OVER BY THE CARD', renderCardLines(ok).join('\n').includes('OVER the line BY THE CARD'));
  t(B, 'the landed-before list is printed', renderCardLines({ measured: true, cards: [inc] }).join('\n').includes('#110'));
  t(B, 'no card named says so', renderCardLines({ measured: true, cards: [] }).join('\n').includes('names no card'));

  const declared = Object.keys(SELF_TEST_BATTERIES);
  if (declared.length < SELF_TEST_BATTERY_FLOOR) failures.push(`the roster declares ${declared.length} batteries, below the pinned ${SELF_TEST_BATTERY_FLOOR}`);
  for (const name of counts.keys()) if (!(name in SELF_TEST_BATTERIES)) failures.push(`a case registered against undeclared battery "${name}"`);
  for (const name of declared) {
    const n = counts.get(name) ?? 0;
    if (n < SELF_TEST_BATTERIES[name]) failures.push(`battery "${name}" registered ${n} case(s), ${SELF_TEST_BATTERIES[name]} pinned`);
  }
  if (failures.length > 0) {
    for (const f of failures) console.error(`✗ ${f}`);
    return 1;
  }
  const total = [...counts.values()].reduce((a, b) => a + b, 0);
  console.log(`✓ card-size --self-test: ${total} cases in ${declared.length} batteries`);
  selfTestReachedVerdict = true;
  return 0;
}

if (isEntrypoint(import.meta.url)) {
  const args = process.argv.slice(2);
  if (args.length === 1 && args[0] === '--self-test') {
    const code = await selfTest();
    if (code === 0 && !selfTestReachedVerdict) {
      console.error('✗ card-size --self-test returned without reaching its verdict');
      process.exit(1);
    }
    process.exit(code);
  }
  console.error('usage: node scripts/pm/card-size.mjs --self-test   (a module: the readers import it)');
  process.exit(1);
}
