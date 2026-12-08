// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * issue-create.filing-gate — the filing gate's refusals on a NEW card, in their own module.
 *
 *   node scripts/pm/issue-create.mjs --self-test     # the battery: "the filing gate: …"
 *
 * This module exports pure functions and runs nothing on import. `issue-create.mjs` is its only
 * caller: `planFrom` asks {@link filingGateRefusals} of every plan, dry run included, and the door's
 * own `--self-test` carries the battery, so the cases run through the plan a seat's command builds.
 *
 * ## What it refuses, and why at the door
 *
 * The rule text is `.claude/skills/pm-dispatch/references/filing-gate.md`. Ruling record 7509993518
 * (R2, 「同意」) dropped the per-PR review follow-up list card: a review item now takes one of four
 * outcomes ({@link REVIEW_ITEM_OUTCOMES}), and only the fourth is a card. Three shapes of card kept
 * arriving that the rule text alone did not stop, so the door refuses each before any request leaves:
 *
 *   (a) a TITLE naming the per-PR list card ({@link REVIEW_FOLLOW_UP_LIST_TITLE});
 *   (b) a `Source: fleet` card labelled `priority:p3` whose body answers no `If-never-done:` line,
 *       answers `nothing`, or answers outside the closed vocabulary ({@link IF_NEVER_DONE_VALUES}) —
 *       the question triage's first-touch audit asks, asked here of the filer. A `nothing` that names
 *       a kept class on the same line ({@link IF_NEVER_DONE_KEPT}) is a card the rule keeps, and plans;
 *   (c) a `Filing gate: ③` line that quotes no maintainer word — ③ is a task the maintainer
 *       directed, and the line carries his words inside 「…」.
 *
 * Every refusal is usage (exit 2) and carries its prescription: what to write instead, or which of
 * the other outcomes the item takes. A body breaking several hears all of them in one refusal.
 *
 * ## What it deliberately does not judge
 *
 *   - Only a body that SAYS `Source: fleet` is read as fleet. One stating no source, or a word
 *     outside the rule's three, is graded fleet by the rule text and is not refused here: the door
 *     refuses what the card says of itself, and triage's first touch corrects the source.
 *   - Only the label decides p3; a grade written in prose is not a label.
 *   - (b) does not ask for the evidence after the value; triage's audit reads that.
 *   - (c) reads the gate line alone: a quotation on a later line is prose, not the line's source.
 *   - A title naming ONE follow-up of a PR is a single finding, and is judged on its body.
 */

/** A title naming the per-PR review follow-up LIST card — the plural is the list. */
export const REVIEW_FOLLOW_UP_LIST_TITLE = /\breview\s+follow[-\s]?ups\s+of\s+PR\b/iu;

/** The four outcomes of a review item, in the rule text's order; only the fourth is a card. */
export const REVIEW_ITEM_OUTCOMES = Object.freeze([
  'fix it in the reviewed PR before it merges (a nit of a few lines)',
  "record it in that PR's `## Acceptance notes`, with no card",
  "append one row to the area's standing sweep card (real, small, and inside that card's entry rule)",
  'file its own card, only for a class ① defect with `reach:` or a user-visible effect, under a title that names the defect',
]);

const outcomesText = () => REVIEW_ITEM_OUTCOMES.map((o, i) => `(${i + 1}) ${o}`).join('; ');

/** The field a fleet p3 card answers, and its closed vocabulary — one list for this door and for triage's audit. */
export const IF_NEVER_DONE_KEY = 'If-never-done';
export const IF_NEVER_DONE_NOTHING = 'nothing';
export const IF_NEVER_DONE_VALUES = Object.freeze(['customer-visible', 'wrong-data', 'security', 'eval', 'shipped-text', 'blocks #N', IF_NEVER_DONE_NOTHING]);
/** The label whose cards owe the answer. */
export const IF_NEVER_DONE_LABEL = 'priority:p3';
/**
 * The kept classes: the grounds on which a card answering `nothing` is still not closed — the first-touch
 * order of `triage-duties.md`. The vocabulary above names an effect on the product and stays closed; a card
 * the rule keeps answers `nothing` truthfully and names its class on the same line,
 * `If-never-done: nothing — kept: CLASS — evidence`. One list for this door and for the label door.
 */
export const IF_NEVER_DONE_KEPT_KEY = 'kept';
/** The class of the North Star's fleet test ("Instruments serve the fleet"): it holds only on a card of the fleet area. */
export const IF_NEVER_DONE_FLEET_KEPT = 'fleet-decision';
export const IF_NEVER_DONE_FLEET_AREA = 'area:fleet';
export const IF_NEVER_DONE_KEPT = Object.freeze(['maintainer-directed', 'irreversible', 'deadline', IF_NEVER_DONE_FLEET_KEPT]);

const PLAIN_VALUES = IF_NEVER_DONE_VALUES.filter((v) => !v.startsWith('blocks'));
const FILED_VALUES = IF_NEVER_DONE_VALUES.filter((v) => v !== IF_NEVER_DONE_NOTHING);
const IF_NEVER_DONE_LINE = new RegExp(`^[ \\t]*(?:[-*][ \\t]+)?[\`*_]*${IF_NEVER_DONE_KEY}[\`*_]*[ \\t]*[:：][ \\t]*(.*)$`, 'imu');
const BLOCKS_VALUE = /^blocks\s+(?:[\w.-]+\/[\w.-]+)?#\d+/iu;
const KEPT_CLASS = new RegExp(`(?:^|[^\\w-])${IF_NEVER_DONE_KEPT_KEY}[ \\t]*[:：][ \\t]*[\`*_]*(${IF_NEVER_DONE_KEPT.join('|')})(?![\\w-])`, 'iu');

/**
 * The body's first `If-never-done:` line. Answers `{ present: false }`, or `{ present: true, raw, value, kept }`
 * where `value` is the vocabulary entry the line opens with (`blocks #N` for a real card reference), or
 * `null` when it opens with none, and `kept` is the kept class a `nothing` answer names after `kept:` on
 * that same line (`null` when it names none, and for every other value).
 */
export function readIfNeverDone(body) {
  const m = IF_NEVER_DONE_LINE.exec(String(body ?? ''));
  if (!m) return { present: false };
  const raw = m[1].trim();
  const bare = raw.replace(/^[`*_\s]+/u, '');
  if (BLOCKS_VALUE.test(bare)) return { present: true, raw, value: 'blocks #N', kept: null };
  const plain = PLAIN_VALUES.find((v) => new RegExp(`^${v}(?![\\w-])`, 'iu').test(bare));
  const kept = plain === IF_NEVER_DONE_NOTHING ? (KEPT_CLASS.exec(bare)?.[1].toLowerCase() ?? null) : null;
  return { present: true, raw, value: plain ?? null, kept };
}

/**
 * True when the answer is a `nothing` the rule keeps on a card carrying these labels: it names a kept class,
 * and `fleet-decision` only on a card of the fleet area.
 */
export function ifNeverDoneKept(answer, labels) {
  if (!answer?.present || !answer.kept) return false; // the reader names a kept class for `nothing` alone
  if (answer.kept !== IF_NEVER_DONE_FLEET_KEPT) return true;
  return (labels ?? []).some((l) => String(l).trim().toLowerCase() === IF_NEVER_DONE_FLEET_AREA);
}

/** What a refused `nothing` says of its `kept:` class: why it did not hold, then how a kept card answers. One sentence pair for both doors. */
export function ifNeverDoneKeptPrescription(answer) {
  const offArea = answer?.kept === IF_NEVER_DONE_FLEET_KEPT ? `\`${IF_NEVER_DONE_KEPT_KEY}: ${IF_NEVER_DONE_FLEET_KEPT}\` holds only on an \`${IF_NEVER_DONE_FLEET_AREA}\` card, and this one is not. ` : '';
  return (
    `${offArea}Only a card the first-touch order keeps stays on this answer, and it names its class on the same line: ` +
    `\`${IF_NEVER_DONE_KEY}: ${IF_NEVER_DONE_NOTHING} — ${IF_NEVER_DONE_KEPT_KEY}: CLASS — evidence\`, CLASS one of ${IF_NEVER_DONE_KEPT.join(' · ')} ` +
    `(\`${IF_NEVER_DONE_FLEET_KEPT}\`: an \`${IF_NEVER_DONE_FLEET_AREA}\` card that names the fleet decision or action that differs once it lands).`
  );
}

const SOURCE_VALUE = /(?:^|[\s·(])Source[ \t]*[:：][ \t]*[`*_]*([A-Za-z]+)/mu;

/** The source the body states of itself: the first `Source: WORD`, lowercased, or `null` when it states none. */
export function filingSource(body) {
  const m = SOURCE_VALUE.exec(String(body ?? ''));
  return m ? m[1].toLowerCase() : null;
}

const GATE_THREE_LINE = /^[ \t]*Filing gate[ \t]*[:：][ \t`*_]*③.*$/imu;
const QUOTED_WORD = /「[^「」]*[^\s「」][^「」]*」/u;

/** (a) The per-PR list card, by its title. */
export function reviewFollowUpTitleRefusal(title) {
  if (!REVIEW_FOLLOW_UP_LIST_TITLE.test(String(title ?? ''))) return null;
  return (
    'the title names a per-PR review follow-up list card (`review follow-ups of PR`), and that card is no longer filed. ' +
    `Each review item takes one of four outcomes: ${outcomesText()}. Nothing gathers a PR's items under one card.`
  );
}

/** (b) A fleet p3 card answers what happens if it is never done, with a value other than `nothing` — or a `nothing` the rule keeps. */
export function ifNeverDoneRefusal({ body, labels }) {
  if (!(labels ?? []).some((l) => String(l).trim().toLowerCase() === IF_NEVER_DONE_LABEL)) return null;
  if (filingSource(body) !== 'fleet') return null;
  const answer = readIfNeverDone(body);
  const notFiled = "a fleet p3 card nobody would miss is not filed: fix it in the PR that found it, record it in that PR's `## Acceptance notes`, or append one row to the area's standing sweep card";
  const write = `write one line-initial \`${IF_NEVER_DONE_KEY}: VALUE — the entry point and what is seen\`, VALUE one of ${FILED_VALUES.join(' · ')} (N a real card number)`;
  if (!answer.present) {
    return `the card is \`Source: fleet\` at \`${IF_NEVER_DONE_LABEL}\` and its body carries no \`${IF_NEVER_DONE_KEY}:\` line. If something is lost when it is never done, ${write}. If the honest answer is \`${IF_NEVER_DONE_NOTHING}\`, ${notFiled}.`;
  }
  if (ifNeverDoneKept(answer, labels)) return null;
  if (answer.value === IF_NEVER_DONE_NOTHING) {
    return `the card is \`Source: fleet\` at \`${IF_NEVER_DONE_LABEL}\` and answers \`${IF_NEVER_DONE_KEY}: ${IF_NEVER_DONE_NOTHING}\` — ${notFiled}. ${ifNeverDoneKeptPrescription(answer)}`;
  }
  if (answer.value === null) {
    return `the card is \`Source: fleet\` at \`${IF_NEVER_DONE_LABEL}\` and its \`${IF_NEVER_DONE_KEY}:\` line opens with no value of the closed vocabulary (it reads \`${answer.raw}\`) — ${write}. If the honest answer is \`${IF_NEVER_DONE_NOTHING}\`, ${notFiled}.`;
  }
  return null;
}

/** (c) A `Filing gate: ③` line carries the maintainer's words. */
export function gateThreeQuoteRefusal(body) {
  const m = GATE_THREE_LINE.exec(String(body ?? ''));
  if (!m || QUOTED_WORD.test(m[0])) return null;
  return (
    'the body\'s `Filing gate: ③` line quotes no maintainer word. ③ is a task the maintainer directed: that line carries his words verbatim inside 「…」, with where and when he said them. ' +
    `A review follow-up or a seat's own finding is not ③ — it takes one of the four outcomes: ${outcomesText()}; a card that is filed names the class it really is (①, ② or ④).`
  );
}

/** Every filing-gate refusal the card earns, in the order (a) (b) (c); an empty list is a card this module lets through. */
export function filingGateRefusals({ title, body, labels }) {
  return [reviewFollowUpTitleRefusal(title), ifNeverDoneRefusal({ body, labels }), gateThreeQuoteRefusal(body)].filter((r) => r !== null);
}
