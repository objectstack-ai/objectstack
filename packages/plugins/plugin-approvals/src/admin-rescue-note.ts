// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#25576] The note an `admin_rescue` request writes on its own timeline, as a
 * stored code and its parameters, rendered in the READER's language.
 *
 * ## What was wrong
 *
 * When an approver slate named no one and the request opened on the
 * organization's administrators (#22824), `openNodeRequest` composed one
 * English sentence ("Routed to this organization's administrators because the
 * approver slate named no one: position 'X' has no holder.") and stored it as
 * the `comment` of a system `sys_approval_action` row. The approvals door
 * served that comment as stored, so a zh-CN, ja-JP or es-ES reader of the
 * timeline read English.
 *
 * ## The stored shape
 *
 * The request's node-config snapshot carries the note as data, under
 * {@link ADMIN_RESCUE_NOTE_SNAPSHOT_KEY}: the id of the timeline row it
 * explains, the abandoned slate and why a declared `fallback` did not help.
 * The snapshot, not a new column, is where a request already keeps what it
 * resolved at open time (`__flowLabel`, `__round`, `__resolvedFrom`), so no
 * schema moves. The row's `comment` stays the English rendering: the audit
 * text the generic data door, the action-history list views and every reader
 * without a locale are served, exactly as before.
 *
 * ## The render, reused
 *
 * The sentence and its clauses are catalog entries in this plugin's `messages`
 * face (`./translations/messages.ts`, `approvalAdminRescue*`). The English is
 * those `en` entries interpolated here, ⛔ never a second spelling; the
 * reader's language is the same entries through `II18nService.t()` at the
 * reader's negotiated locale (`ReaderLabels.sentence`, `reader-locale-labels.ts`
 * — the one way the approvals door picks a reader's language). A clause the
 * pack does not hold falls back to its English; a note sentence the pack does
 * not hold leaves the stored comment as it is.
 *
 * A row written before this note existed has no snapshot entry, so it is served
 * as stored: the English it always carried. Its clauses survive only inside that
 * prose, and parsing prose back into a code is the defect this module replaces,
 * so no backfill recovers them.
 */

import { approvalMessageKey, interpolate } from './approval-notification-text.js';
import { enMessages, type ApprovalMessageId } from './translations/messages.js';

/** Why a declared `onEmptyApprovers: 'fallback'` did not name anyone. */
export type AdminRescueFallback = 'not_declared' | 'resolved_to_no_one';

/** The node-config snapshot key the note rides under. */
export const ADMIN_RESCUE_NOTE_SNAPSHOT_KEY = '__adminRescueNote';

/** The note as the request's snapshot stores it. */
export interface AdminRescueNote {
  /** The `sys_approval_action` row (an `action: 'comment'` with no actor) this note is. */
  readonly action_id: string;
  /** The slate that named no one, as resolved: `type:value` slots and anything else it held. */
  readonly abandoned: readonly string[];
  /** Set when the node declared `onEmptyApprovers: 'fallback'` and it did not help. */
  readonly fallback?: AdminRescueFallback;
  /**
   * [#25573] Set when the slate named a person, the request's submitter, and
   * the node's `excludeSubmitter: true` removed them: the slate named no one
   * else, which "no approver resolved to a person" would misstate.
   */
  readonly submitter_excluded?: true;
  /** [#46497] Set, in place of {@link submitter_excluded}, when the node's `excludeUsersInFields` removed somebody. */
  readonly users_excluded?: true;
  /**
   * [#39801] The administrators' slate the request opened on, as resolved:
   * what {@link waitsOnAdministratorsOnly} reads to tell a request still
   * waiting on them from one handed on. Absent on a note written before it was
   * recorded.
   */
  readonly opened_on?: readonly string[];
}

/** One catalog sentence and its params. */
interface Clause {
  readonly id: ApprovalMessageId;
  readonly params: Readonly<Record<string, string>>;
}

/**
 * The catalog word of each approver type a slot that resolved to no one is
 * written under (`resolveApproverSpec`'s `type:value` fallback): this note and
 * the no-approver note (`no-approver-note.ts`) name a reader's slot by it. The
 * English a row stores keeps the type's token: it is the audit text. A slot of
 * any other type (a stored `role:` or `queue:` slot, a `bu` dialect) has no
 * word and is named by its token, in every language.
 */
export const APPROVER_TYPE_WORDS: Readonly<Record<string, ApprovalMessageId>> = {
  position: 'approvalApproverTypePosition',
  team: 'approvalApproverTypeTeam',
  department: 'approvalApproverTypeDepartment',
  org_membership_level: 'approvalApproverTypeOrgMembershipLevel',
};

/** Renders a catalog sentence in some language, or answers `undefined` when it cannot. */
export type ApprovalSentenceRender = (
  key: string,
  params: Readonly<Record<string, string>>,
) => string | undefined;

/** Whom an exclusion of the step took off the slate: its submitter only, or people its record names. */
export type AdminRescueExclusion = 'submitter' | 'users';

const exclusionOf = (note: Pick<AdminRescueNote, 'submitter_excluded' | 'users_excluded'>): AdminRescueExclusion | undefined =>
  (note.users_excluded ? 'users' : note.submitter_excluded ? 'submitter' : undefined);

/**
 * The reason's clauses: one per abandoned `type:value` slot, then the
 * exclusion's, then the fallback's.
 */
function reasonClauses(
  abandoned: readonly string[],
  fallback: AdminRescueFallback | undefined,
  excluded?: AdminRescueExclusion,
): Clause[] {
  const clauses: Clause[] = abandoned
    .filter((slot) => !!slot && slot.includes(':'))
    .map((slot): Clause => {
      const at = slot.indexOf(':');
      const type = slot.slice(0, at);
      const value = slot.slice(at + 1);
      return type === 'position'
        ? { id: 'approvalAdminRescuePositionUnheld', params: { value } }
        : { id: 'approvalAdminRescueSlotUnresolved', params: { type, value } };
    });
  if (excluded === 'submitter') clauses.push({ id: 'approvalAdminRescueSubmitterExcluded', params: {} });
  if (excluded === 'users') clauses.push({ id: 'approvalAdminRescueUsersExcluded', params: {} });
  if (!clauses.length) clauses.push({ id: 'approvalAdminRescueNoApprover', params: {} });
  if (fallback === 'resolved_to_no_one') clauses.push({ id: 'approvalAdminRescueFallbackUnresolved', params: {} });
  if (fallback === 'not_declared') clauses.push({ id: 'approvalAdminRescueFallbackUndeclared', params: {} });
  return clauses;
}

const english = (clause: Clause): string => interpolate(enMessages[clause.id], clause.params);

/**
 * Why the slate named no one, in English: the audit snapshot's
 * `admin_rescue:reason` and the log lines.
 */
export function adminRescueReason(
  abandoned: readonly string[],
  fallback: AdminRescueFallback | undefined,
  excluded?: AdminRescueExclusion,
): string {
  return reasonClauses(abandoned, fallback, excluded)
    .map(english).join(enMessages.approvalAdminRescueReasonSeparator);
}

/**
 * [#35418] A position's display label for the reader, or `undefined` when none
 * is known (the position's name then stands).
 */
export type PositionLabelOf = (positionName: string) => string | undefined;

/**
 * The note's text. With no `render`, the English the row stores; with one,
 * the reader's language, or `undefined` when the note sentence itself is not
 * rendered (the stored comment then stands).
 *
 * [#35418] With `positionLabel` too, an unheld position is named by the label
 * it answers (`岗位「销售经理」无人任职`), never by its machine name
 * (`crm_sales_manager`), wherever one is known. The stored English keeps the
 * name: it is the audit text, and it identifies the position exactly.
 *
 * Any other slot's approver type is named by its word in the reader's pack
 * (`团队「ops」`), never by its token; the stored English keeps the token.
 */
export function adminRescueNoteText(note: Omit<AdminRescueNote, 'action_id'>): string;
export function adminRescueNoteText(
  note: Omit<AdminRescueNote, 'action_id'>,
  render: ApprovalSentenceRender,
  positionLabel?: PositionLabelOf,
): string | undefined;
export function adminRescueNoteText(
  note: Omit<AdminRescueNote, 'action_id'>,
  render?: ApprovalSentenceRender,
  positionLabel?: PositionLabelOf,
): string | undefined {
  const clauses = reasonClauses(note.abandoned, note.fallback, exclusionOf(note));
  if (!render) {
    const reason = clauses.map(english).join(enMessages.approvalAdminRescueReasonSeparator);
    return interpolate(enMessages.approvalAdminRescueNote, { reason });
  }
  const separator = render(approvalMessageKey('approvalAdminRescueReasonSeparator'), {})
    ?? enMessages.approvalAdminRescueReasonSeparator;
  const reason = clauses
    .map((clause) => labelledPosition(clause, positionLabel))
    .map((clause) => renderedClause(clause, render) ?? english(clause))
    .join(separator);
  return render(approvalMessageKey('approvalAdminRescueNote'), { reason });
}

/**
 * One clause in `render`'s language, a slot's approver type by its word there;
 * `undefined` when the pack lacks the clause or the word, so a clause is never
 * half in each language.
 */
function renderedClause(clause: Clause, render: ApprovalSentenceRender): string | undefined {
  const word = clause.id === 'approvalAdminRescueSlotUnresolved' ? APPROVER_TYPE_WORDS[clause.params.type] : undefined;
  if (!word) return render(approvalMessageKey(clause.id), clause.params);
  const type = render(approvalMessageKey(word), {});
  return type === undefined ? undefined : render(approvalMessageKey(clause.id), { ...clause.params, type });
}

/** An unheld position's clause, its `value` the position's label where `positionLabel` knows one. */
function labelledPosition(clause: Clause, positionLabel: PositionLabelOf | undefined): Clause {
  if (clause.id !== 'approvalAdminRescuePositionUnheld' || !positionLabel) return clause;
  const label = positionLabel(clause.params.value);
  return label ? { ...clause, params: { ...clause.params, value: label } } : clause;
}

/** The position names an admin_rescue note's abandoned slate holds, each once. */
export function adminRescuePositions(note: Pick<AdminRescueNote, 'abandoned'>): string[] {
  return slatePositions(note.abandoned);
}

/** [#36035] The position names a slate's `type:value` slots hold, each once: the no-approver note's too. */
export function slatePositions(slots: readonly string[]): string[] {
  const names = new Set<string>();
  for (const slot of slots) {
    if (typeof slot === 'string' && slot.startsWith('position:') && slot.length > 'position:'.length) {
      names.add(slot.slice('position:'.length));
    }
  }
  return [...names];
}

/**
 * The note a parsed node-config snapshot carries, or `undefined` when it
 * carries none or one this module did not write (the stored comment stands).
 */
export function adminRescueNoteOf(snapshot: unknown): AdminRescueNote | undefined {
  if (!snapshot || typeof snapshot !== 'object') return undefined;
  const note = (snapshot as Record<string, unknown>)[ADMIN_RESCUE_NOTE_SNAPSHOT_KEY];
  if (!note || typeof note !== 'object') return undefined;
  const { action_id, abandoned, fallback, submitter_excluded, users_excluded } = note as Record<string, unknown>;
  if (typeof action_id !== 'string' || !action_id) return undefined;
  if (!Array.isArray(abandoned) || !abandoned.every((slot) => typeof slot === 'string')) return undefined;
  if (fallback !== undefined && fallback !== 'not_declared' && fallback !== 'resolved_to_no_one') return undefined;
  if (submitter_excluded !== undefined && submitter_excluded !== true) return undefined;
  if (users_excluded !== undefined && users_excluded !== true) return undefined;
  // A malformed slate costs only the slate: the note itself still renders.
  const { opened_on } = note as Record<string, unknown>;
  const slate = Array.isArray(opened_on) && opened_on.every((slot) => typeof slot === 'string')
    ? opened_on as string[]
    : undefined;
  return {
    action_id, abandoned, ...(fallback ? { fallback } : {}), ...(submitter_excluded ? { submitter_excluded } : {}),
    ...(users_excluded ? { users_excluded } : {}),
    ...(slate ? { opened_on: slate } : {}),
  };
}

/**
 * [#39801] Whether a request waits only on the organization's administrators
 * its `admin_rescue` opened on: it is pending, its snapshot carries the note
 * with the slate it opened on, and every slot still pending is on that slate.
 * A request reassigned or escalated to anyone else, and one whose note
 * predates the recorded slate, answer `false`: the served
 * `ApprovalRequestRow.admin_rescue` is never a guess.
 */
export function waitsOnAdministratorsOnly(
  snapshot: unknown,
  status: unknown,
  pending: readonly string[],
): boolean {
  if (status !== 'pending' || !pending.length) return false;
  const slate = adminRescueNoteOf(snapshot)?.opened_on;
  if (!slate?.length) return false;
  const on = new Set(slate);
  return pending.every((slot) => on.has(slot));
}
