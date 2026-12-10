// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * label-write.first-touch — the existence test at triage's first touch, asked of the label door.
 *
 *   node scripts/pm/label-write.mjs --self-test     # the battery: "the first-touch existence test: …"
 *
 * This module exports pure functions and runs nothing on import. `label-write.mjs` is its only caller:
 * `runLabelWrite` asks {@link firstTouchExistenceRefusal} of every write that folds a comment
 * (`--comment-file`), at step ② on step ①'s own read, before the transport — dry run included — and the
 * door's own `--self-test` carries the battery. It lives beside the door because `label-write.mjs` is far
 * over 1,000 lines: a new rule family goes into a sibling module and the original adds only the call.
 *
 * ## What it refuses, and why at the door
 *
 * The rule text is `.claude/skills/pm-dispatch/references/triage-duties.md`: every first-touch audit
 * (`Triage:`) carries a line-initial `If-never-done:` answering what is lost if the card is never done, from
 * a closed vocabulary, and a card whose honest answer is `nothing` is not queued. The North Star already
 * said that a p3 with no effect is closed at first touch and never queued; no tool read it, so audits that
 * wrote "no effect" still queued their cards. Ruling record 7509993518 (R1, 「同意」: triage closes on its own
 * every class except cost-against-benefit) makes the test mechanical, here:
 *
 *   a write whose TARGET leaves the card at `priority:p3` with `pm:queue` or `pm:blocked`, folding a
 *   comment with a line-initial `Triage:`, is refused (exit 2, zero writes) unless that comment carries
 *   `If-never-done:` opening with a value of the vocabulary other than `nothing` — or with a `nothing`
 *   the rule keeps.
 *
 * The refusal names the two legal routes for a card nobody would miss: close it `not_planned` with the
 * reason, or fold it as one row of the area's weekly sweep card and close it.
 *
 * ## A `nothing` the rule keeps
 *
 * The same first-touch order keeps a card that answers `nothing`: the kept grounds of the p3 close rule the
 * vocabulary has no value for (the maintainer directed it; it is irreversible or has a hard deadline), and an
 * `area:fleet` card that names the fleet decision or action that differs once it lands (the North Star,
 * "Instruments serve the fleet": such a card competes with product cards). The vocabulary names an effect on
 * the product and stays closed, so such an audit answers `nothing` truthfully and names its class on the same
 * line, `If-never-done: nothing — kept: CLASS — evidence`; the door lets that p3 queue, and a refused
 * `nothing` is told the line. `fleet-decision` holds only on a target carrying `area:fleet`.
 *
 * ## One vocabulary
 *
 * The key, the values, the kept classes and the reader are IMPORTED from `issue-create.filing-gate.mjs`, the
 * filing door's module, which asks the same question of a fleet p3 card at filing — ⛔ never a second list here.
 *
 * ## What it deliberately does not judge
 *
 *   - A write that folds no comment, or folds a comment with no line-initial `Triage:` (a claim, a release,
 *     a verdict), is not a first-touch audit and is not asked.
 *   - Only the target's labels decide: a p3 card moved to `pm:dispatched`, or a p2 queued, is not asked.
 *   - It does not read the evidence after the value or after the kept class; triage's review of the audit
 *     reads that.
 *   - It is the label door's rule and claims nothing about a write that reaches the board another way.
 */

import { IF_NEVER_DONE_KEY, IF_NEVER_DONE_LABEL, IF_NEVER_DONE_NOTHING, IF_NEVER_DONE_VALUES, ifNeverDoneKept, ifNeverDoneKeptPrescription, readIfNeverDone } from './issue-create.filing-gate.mjs';

/** The rule file the refusal points at. */
export const FIRST_TOUCH_RULE_PATH = '.claude/skills/pm-dispatch/references/triage-duties.md';
/** The states that park a card for dispatch: a p3 nobody would miss sits in neither. */
export const FIRST_TOUCH_PARKED_STATES = Object.freeze(['pm:queue', 'pm:blocked']);
/** A first-touch audit: the folded comment carries a line opening `Triage:`. */
const TRIAGE_AUDIT_LINE = /^[ \t]*(?:[-*][ \t]+)?[`*_]*Triage[`*_]*[ \t]*:/mu;

const FILED_VALUES = IF_NEVER_DONE_VALUES.filter((v) => v !== IF_NEVER_DONE_NOTHING);
const lowerSet = (labels) => new Set((labels ?? []).map((l) => String(l).trim().toLowerCase()));

/** True when the comment is a first-touch audit (a line-initial `Triage:`). */
export function isTriageAudit(comment) {
  return TRIAGE_AUDIT_LINE.test(String(comment ?? ''));
}

/**
 * The refusal, or `null`. `target` is the write's target label set; `comment` the folded comment's text
 * (`''` when none). Asked only of a target at `priority:p3` beside `pm:queue` or `pm:blocked` with a
 * `Triage:` audit folded; a `nothing` that names a kept class holding on the target is let through.
 */
export function firstTouchExistenceRefusal({ target = [], comment = '', ref = 'the card' } = {}) {
  const labels = lowerSet(target);
  if (!labels.has(IF_NEVER_DONE_LABEL)) return null;
  const parked = FIRST_TOUCH_PARKED_STATES.filter((s) => labels.has(s));
  if (parked.length === 0) return null;
  if (!isTriageAudit(comment)) return null;
  const answer = readIfNeverDone(comment);
  if (answer.present && answer.value !== null && answer.value !== IF_NEVER_DONE_NOTHING) return null;
  if (ifNeverDoneKept(answer, target)) return null;
  const at = `this write leaves ${ref} at \`${IF_NEVER_DONE_LABEL}\` with \`${parked.join('` and `')}\` under a \`Triage:\` audit`;
  const why =
    !answer.present
      ? `that carries no line-initial \`${IF_NEVER_DONE_KEY}:\``
      : answer.value === IF_NEVER_DONE_NOTHING
        ? `that answers \`${IF_NEVER_DONE_KEY}: ${IF_NEVER_DONE_NOTHING}\``
        : `whose \`${IF_NEVER_DONE_KEY}:\` line opens with no value of the closed vocabulary (it reads \`${answer.raw}\`)`;
  const write = `If something is lost when it is never done, add one line \`${IF_NEVER_DONE_KEY}: VALUE — the entry point and what is seen\`, VALUE one of ${FILED_VALUES.join(' · ')} (N a real card number).`;
  const routes =
    `A p3 nobody would miss is not queued; it takes one of the two legal routes: (1) close it \`not_planned\` with the reason; ` +
    `(2) fold it as one row of the area's weekly sweep card and close it (${FIRST_TOUCH_RULE_PATH}, the first-touch order).`;
  return `${at} ${why}. ${answer.value === IF_NEVER_DONE_NOTHING ? `${routes} ${ifNeverDoneKeptPrescription(answer)}` : `${write} ${routes}`}`;
}
