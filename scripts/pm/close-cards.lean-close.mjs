// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * close-cards.lean-close — what a closing comment must say, and which cards the fleet may not close
 * `not_planned` on its own word: the lean-close contract `close-cards.mjs` holds every row to, and its skip
 * row 6. A sibling module of `close-cards.mjs` (`.claude/agents/os-dev.md`: a new concern in a file over 1,000
 * lines goes to a sibling module). That file — the door: its CLI, the skip matrix, the three steps — imports
 * and re-exports every name here, and its self-test batteries pin this file (`CLOSED_AS_BATTERY`,
 * `KEPT_CLASSES_BATTERY`). No entrypoint: nothing runs on import.
 *
 * ⛔ This file never imports `close-cards.mjs`, which imports it: the one thing it needs from there, the page
 * walk, is handed in (`keepSignalsReader`).
 *
 * ## The lean close — a class, a reopen line, one label, and the kept classes
 *
 * Every closing comment opens, after the seat's signature, with
 * `Closed-as: CLASS · Reopen-when: OBSERVABLE CONDITION`; CLASS is one of the
 * fixed `LEAN_CLOSE_CLASSES`, exported for the weekly backlog review. A
 * comment without it is refused by the pre-flight, before any write. The list
 * follows the maintainer's ruling (R1 and R3 of the triage analysis, all
 * answered 「同意」, ruling record 7509993518): triage closes every class on
 * its own authority but `cost-benefit`, which stays his — refused without a
 * `Ruling-ref:` line quoting him. Every close writes the `lean-close` label
 * in the same stroke, so `label:lean-close` lists the closes this tool made
 * and the weekly count reads closures by class and reopens off it.
 *
 * The KEPT CLASSES (the door's skip row 6): a body line opening `Source: maintainer`, or a
 * `Filing gate: ③` line that quotes his words (one with no quoted word is
 * not a keep); a grade label-write's own `refuseHandSetGrade` reads as a
 * person's; the `security` label; a sub-issue parent that is an open
 * `pm:epic`; a `Kept open ·` record on the thread; an eval path in the body
 * (scenario cards, scorers, `skill-evals`). The grade costs one events walk,
 * only on a graded card, and the parent one read (`404` = no parent); a read
 * that does not answer STOPS the run, as the timeline does. A `Ruling-ref:`
 * line with a non-empty quotation is the maintainer's ruling: the card closes
 * and the classes are not read. A bare comment id after the key quotes nobody.
 */

import { readSignatureLine, stripSignatureLine } from './check-half-states.mjs';
import { GRADE_LABEL_PREFIX, RULING_REF_KEY, classifyHttp, labelKey, refuseHandSetGrade } from './label-write.mjs';

/** The label written in the same stroke as every close this tool makes: `label:lean-close` lists them all. */
export const LEAN_CLOSE_LABEL = 'lean-close';

/**
 * The fixed close classes (header: the lean close), shared with the weekly
 * backlog review. ⛔ Never a free string: the weekly count reads closures by
 * class, and a misspelt class is one nobody counts.
 */
export const LEAN_CLOSE_CLASSES = Object.freeze([
  'no-effect', // an internal change with no behaviour change
  'delivered', // the fix landed; the comment names the evidence
  'premise-gone', // the premise no longer holds on main; the comment names the evidence
  'fleet-wording', // fleet process wording
  'adr-backfill', // ADR backfill wording, folded into the ADR revisions card
  'sweep-row', // small real work, folded as a sweep row
  'rare-edge', // only coincidence or bad input, a retry cures it, no wrong data, no security effect
  'paused-line', // a fleet leaf card on a paused line
  'duplicate', // the same mechanism as a named card
  'cost-benefit', // cost weighed against benefit: the maintainer's alone
]);

/** The classes only the maintainer closes (ruling R1): refused without a `Ruling-ref:` line quoting him. */
export const MAINTAINER_ONLY_CLASSES = Object.freeze(['cost-benefit']);

export const CLOSED_AS_KEY = 'Closed-as:';
export const REOPEN_WHEN_KEY = 'Reopen-when:';
export const KEPT_OPEN_MARK = 'Kept open ·';
export const SECURITY_LABEL = 'security';
export const EPIC_LABEL = 'pm:epic';
/** The kept classes, in the order `keepReasons` reports them (header: the lean close). */
export const KEPT_CLASSES = Object.freeze(['maintainer-source', 'hand-set-grade', 'security', 'epic-child', 'kept-open', 'eval']);

/** The line the contract asks for, spelled once for every refusal. */
export const CLOSED_AS_SHAPE = `${CLOSED_AS_KEY} CLASS · ${REOPEN_WHEN_KEY} OBSERVABLE CONDITION`;

// `close-cards.mjs`'s own two one-liners, spelled again here: importing them would close a module cycle.
const render = (values) => (values.length ? values.map((v) => `\`${v}\``).join(', ') : 'none');
const labelNamesOf = (raw) => (Array.isArray(raw) ? raw : []).map((l) => (typeof l === 'string' ? l : l?.name)).filter(Boolean);

// ---------------------------------------------------------------------------
// The lean close — what a closing comment must say, and which cards the fleet
// may not close `not_planned` on its own word. Pure but for `readKeepSignals`,
// which is handed its transport. The class list is exported for the weekly
// backlog review, so the two speak one vocabulary.
// ---------------------------------------------------------------------------


/** Reopen conditions that name nothing a reader could observe. */
const EMPTY_CONDITIONS = new Set(['', '-', 'none', 'n/a', 'na', 'never', 'tbd', 'todo']);

/** A non-empty quotation: 「…」, “…” or "…" with a non-blank inside. */
const QUOTED = /「[^」]*\S[^」]*」|“[^”]*\S[^”]*”|"[^"]*\S[^"]*"/u;

/** Does this text carry a non-empty quotation? Pure. */
export function quotesWords(text) {
  return QUOTED.test(String(text ?? ''));
}

export const linesOf = (text) => String(text ?? '').split(/\r?\n/u);

/** The first `Ruling-ref:` line that quotes the maintainer, or null. A bare comment id after the key is not a quote of him. Pure. */
export function rulingRefQuote(text) {
  return linesOf(text).find((line) => line.startsWith(RULING_REF_KEY) && quotesWords(line.slice(RULING_REF_KEY.length))) ?? null;
}

/**
 * The comment's `Closed-as:` line, read off the first non-empty line after
 * one leading signature: `{ ok: true, cls, reopenWhen, line }`, or
 * `{ ok: false, line, why }`. Pure.
 */
export function readClosedAs(text) {
  const body = readSignatureLine(text) === null ? String(text ?? '') : stripSignatureLine(text);
  const line = linesOf(body).find((l) => l.trim() !== '')?.trim() ?? '';
  const m = new RegExp(`^${CLOSED_AS_KEY}\\s*\`?([A-Za-z-]+)\`?\\s*·\\s*${REOPEN_WHEN_KEY}(.*)$`, 'u').exec(line);
  if (!m) return { ok: false, line, why: `the first line after the signature is not \`${CLOSED_AS_SHAPE}\`` };
  const cls = m[1].toLowerCase();
  const reopenWhen = m[2].trim();
  if (!LEAN_CLOSE_CLASSES.includes(cls)) return { ok: false, line, why: `\`${m[1]}\` is not a close class` };
  if (EMPTY_CONDITIONS.has(reopenWhen.toLowerCase().replace(/[.`]/gu, ''))) return { ok: false, line, why: `\`${REOPEN_WHEN_KEY}\` names no observable condition` };
  return { ok: true, cls, reopenWhen, line };
}

/** Why this closing comment is refused under the contract (header: the lean close), or null. Pure. */
export function closedAsRefusal(text) {
  const read = readClosedAs(text);
  if (!read.ok) {
    return (
      `close-cards: REFUSED — ${read.why}.\n` +
      `  line:  ${read.line.length > 160 ? `${read.line.slice(0, 160)}…` : read.line || '(none)'}\n` +
      `  write: \`${CLOSED_AS_SHAPE}\` as the first line after the signature; CLASS one of ${render(LEAN_CLOSE_CLASSES)}, and a reopen condition a reader can observe.\n` +
      '  The weekly count reads closures by class, and the reopen line is how a wrong close is found.'
    );
  }
  if (MAINTAINER_ONLY_CLASSES.includes(read.cls) && rulingRefQuote(text) === null) {
    return (
      `close-cards: REFUSED — \`${read.cls}\` is the maintainer's to close (ruling R1, ruling record 7509993518), and the comment carries no ` +
      `\`${RULING_REF_KEY}\` line quoting him. Put his words on a line opening \`${RULING_REF_KEY}\`, or leave the card open.`
    );
  }
  return null;
}

/** Eval paths a card body may name (`triage-duties.md`: scenario cards, scorers, `skill-evals`). */
export const EVAL_PATH_PATTERNS = Object.freeze([
  /\bdocs\/qa\/scenarios\b/u,
  /\bpackages\/qa\/scenarios\b/u,
  /\bdocs\/qa\/studio-benchmark\b/u,
  /\bskills\/[\w.-]+\/evals\b/u,
  /\bskill-evals\b/u,
  /[\w./-]*scorers?(?:\/|\.(?:m?[jt]s|json|md)\b)/iu,
]);

/** A line opening `Source: maintainer`, past a list marker or emphasis; a quotation line is not one. */
const SOURCE_MAINTAINER = /^\s*(?:[-*+]\s+)?[*_`]*Source:[*_`]*\s*`?maintainer\b/iu;
const GATE_THREE = /Filing gate:[*_`]*\s*`?③/u;

/**
 * Every kept class the card is in, as `{ cls, detail }` rows in
 * `KEPT_CLASSES` order, read off what the caller already holds. Pure.
 *
 *   card      the live card (body, labels)
 *   thread    every comment on it
 *   handSet   `refuseHandSetGrade`'s answer for its grades (a sentence is a keep)
 *   parent    its sub-issue parent, or null when it has none
 */
export function keepReasons({ card = {}, thread = [], handSet = null, parent = null } = {}) {
  const rows = [];
  const body = linesOf(card?.body);
  const source = body.find((l) => SOURCE_MAINTAINER.test(l));
  const gate = body.find((l) => GATE_THREE.test(l) && quotesWords(l));
  if (source || gate) rows.push({ cls: 'maintainer-source', detail: `the body line \`${(source ?? gate).trim().slice(0, 120)}\`` });
  if (typeof handSet === 'string') rows.push({ cls: 'hand-set-grade', detail: handSet.replace(/ — .*$/su, '') });
  if (labelNamesOf(card?.labels).some((l) => labelKey(l) === SECURITY_LABEL)) rows.push({ cls: 'security', detail: `the \`${SECURITY_LABEL}\` label` });
  if (parent && parent.state === 'open' && labelNamesOf(parent.labels).some((l) => labelKey(l) === EPIC_LABEL)) {
    rows.push({ cls: 'epic-child', detail: `its sub-issue parent #${parent.number} is an open \`${EPIC_LABEL}\`` });
  }
  const kept = (Array.isArray(thread) ? thread : []).find((c) => linesOf(c?.body).some((l) => l.trim().startsWith(KEPT_OPEN_MARK)));
  if (kept) rows.push({ cls: 'kept-open', detail: `comment ${kept.id ?? '(no id)'} carries a \`${KEPT_OPEN_MARK}\` record` });
  const evalHit = EVAL_PATH_PATTERNS.map((re) => re.exec(card?.body ?? '')?.[0]).find(Boolean);
  if (evalHit) rows.push({ cls: 'eval', detail: `the body names the eval path \`${evalHit}\`` });
  return rows;
}

/**
 * The two reads the kept classes owe beyond the card and its thread: the label
 * events (only when the card carries a grade), judged by label-write's
 * `refuseHandSetGrade`, and the sub-issue parent. Answers
 * `{ ok: true, handSet, parent }`, or `{ ok: false, what, walk }` when a read
 * did not answer — ⛔ a keep is never decided on an unread signal. A `404` on
 * the parent read is the platform's "no parent" (card-pick reads it so).
 *
 * Built by `keepSignalsReader({ walkPages })`: the page walk is `close-cards.mjs`'s own, handed in, because
 * ⛔ this file never imports that one (it imports this). `close-cards.mjs` exports the built reader under this
 * name, so its importers call it unchanged.
 */
export function keepSignalsReader({ walkPages }) {
  return async function readKeepSignals(call, base, { card, thread, ref } = {}) {
    const grades = [...new Set(labelNamesOf(card?.labels).map(labelKey).filter((l) => l.startsWith(GRADE_LABEL_PREFIX)))].sort();
    let handSet = null;
    if (grades.length > 0) {
      const events = await walkPages(call, (page) => `${base}/events?per_page=100&page=${page}`);
      if (!events.ok) return { ok: false, what: 'the label events', walk: events };
      handSet = refuseHandSetGrade({ grades, events: events.events, comments: thread, rulingRef: false, ref });
    }
    const res = await call(`${base}/parent`, {});
    if (res.status === 404) return { ok: true, handSet, parent: null };
    const verdict = classifyHttp({ status: res.status, op: 'card-read', rateRemaining: res.rateRemaining });
    if (verdict !== 'ok') return { ok: false, what: 'the sub-issue parent', walk: { ok: false, reason: 'transport', verdict, res } };
    return { ok: true, handSet, parent: res.json ?? null };
  };
}

/**
 * Skip row 6 for ONE plan row, after its thread is read and before anything is sent. `close-cards.mjs` records
 * `lines` in order and acts on `verdict`: `none` — not a `not_planned` close, or its comment's `Ruling-ref:` line
 * quotes the maintainer (his ruling: the classes are not read), or no kept class; `stop` — a read did not answer,
 * ⛔ zero writes on the card (`refusal` picks the exit); `kept` — skipped by name (`why`, `classes`).
 */
export async function judgeKeptClasses({ call, base, repo, issue, reason, row, card, thread, readKeepSignals, stopNote }) {
  const lines = [];
  if (reason !== 'not_planned') return { verdict: 'none', lines };
  const ruling = rulingRefQuote(row.text);
  if (ruling) {
    lines.push(`#${issue} kept classes not read — the comment's \`${RULING_REF_KEY}\` line quotes the maintainer: \`${ruling.slice(0, 120)}\``);
    return { verdict: 'none', lines };
  }
  const signals = await readKeepSignals(call, base, { card, thread, ref: `${repo}#${issue}` });
  if (!signals.ok) {
    const w = signals.walk;
    lines.push(
      w.reason === 'not-exhausted'
        ? `#${issue} ${signals.what.toUpperCase()} NOT EXHAUSTED — still full pages at the ${w.pages}-page cap.`
        : `#${issue} COULD NOT READ ${signals.what.toUpperCase()} — ${w.res?.call ?? 'the call'} -> HTTP ${w.res?.status}${w.res?.detail ? ` (${w.res.detail})` : ''}`,
    );
    lines.push(`⛔ STOPPING. Whether #${issue} is in a kept class cannot be told from a read that did not answer. ⛔ ZERO writes on #${issue}. ${stopNote()}`);
    return { verdict: 'stop', lines, refusal: w.verdict === 'refusal' };
  }
  const kept = keepReasons({ card, thread, handSet: signals.handSet, parent: signals.parent });
  if (kept.length === 0) return { verdict: 'none', lines };
  const why = `kept class ${kept.map((k) => `${k.cls} (${k.detail})`).join('; ')} — not closed \`not_planned\` on the fleet's word; a comment with a \`${RULING_REF_KEY}\` line quoting the maintainer closes it`;
  lines.push(`#${issue} SKIP ${why}`);
  return { verdict: 'kept', lines, why, classes: kept.map((k) => k.cls) };
}
