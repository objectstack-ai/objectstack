// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The note a request writes on its own timeline when it opens on the slate
 * that names no one, and the remedy the decision door names to a submitter it
 * refuses on a slate that names no one else. Stored as a code and rendered in
 * the READER's language, the shape `submitter-exclusion-note.ts` gives its
 * note. The remind door's cool-down refusal, the other refusal a submitter
 * reads in their own language, is composed here the same way
 * (`remindThrottledUserMessage`).
 *
 * ## Why the request says so
 *
 * A request opens on that slate when no approver resolved to a person and no
 * administrator other than its submitter could take it (an organization of
 * one, whose step sets `excludeSubmitter`, is the common case). No inbox lists
 * it and no approver is told, so without this note its submitter sees only
 * "Submitted". The ruled outcome stands — the submitter never approves their
 * own request, not even through the administrator override — so the note
 * names the way forward instead: an organization administrator adds a member
 * who can approve it. When the slate kept the `type:value` literals that
 * resolved to no one (an unstaffed position), the note names them, and a
 * member who holds one takes that slot once added; when nothing is left on
 * the slate, the request is reassigned to that member.
 */

import {
  APPROVAL_LIST_PARAM_MAX_ITEMS,
  approvalMessageKey,
  interpolate,
  type ApprovalListParam,
  type ApprovalScalarParam,
  type ApprovalTextParam,
} from './approval-notification-text.js';
import { enMessages, type ApprovalMessageId } from './translations/messages.js';
import {
  APPROVER_TYPE_WORDS, slatePositions, type ApprovalSentenceRender, type PositionLabelOf,
} from './admin-rescue-note.js';
import { isPlatformAdminAddress, slateNamesAPerson } from './approver-address.js';
import { positionLabelKey } from './reader-locale-labels.js';

/** The node-config snapshot key the note rides under. */
export const NO_APPROVER_NOTE_SNAPSHOT_KEY = '__noApproverNote';

/**
 * The note as the request's snapshot stores it.
 *
 * [#36035] A note stores the slate's literals as `slots`, the `type:value`
 * references themselves, so a read can name a position by its label the way
 * the administrators' note does (`adminRescueNoteText`). A note written before
 * stored `who` instead: the literals pre-composed as English, which no read
 * can take apart again, so it is rendered exactly as it always was.
 */
export interface NoApproverNote {
  /** The `sys_approval_action` row (an `action: 'comment'` with no actor) this note is. */
  readonly action_id: string;
  /** The slate's literals, as `type:value`, which a member must hold; absent when it kept none. */
  readonly slots?: readonly string[];
  /** A note written before `slots`: the literals as `type 'value'`, read as stored. */
  readonly who?: string;
  /**
   * [#46497] Set where approvers are left, and fewer than the step asks: a
   * place somebody was taken out of is held by nobody
   * (`approval-service/excluded-places.ts`).
   */
  readonly place?: true;
  /** [#46497] The notes this request's timeline had before this one, so each still renders in the reader's language. */
  readonly earlier?: readonly NoApproverNote[];
}

/** The literals on `slate` a member must hold, as `type:value`, or `undefined` when it holds none. */
export function noApproverSlots(slate: readonly string[]): string[] | undefined {
  const slots = slate.filter((slot) => !!slot && slot.includes(':') && !isPlatformAdminAddress(slot));
  return slots.length ? slots : undefined;
}

/** One literal of a slate, split at its first `:`. */
interface Slot {
  readonly type: string;
  readonly value: string;
}

function slotsOf(slate: readonly string[]): Slot[] {
  return (noApproverSlots(slate) ?? []).map((slot) => ({
    type: slot.slice(0, slot.indexOf(':')),
    value: slot.slice(slot.indexOf(':') + 1),
  }));
}

/** A slot's value as named: a position by the label `positionLabel` knows, else as configured. */
function slotValue(slot: Slot, positionLabel: PositionLabelOf | undefined): string {
  return (slot.type === 'position' && positionLabel?.(slot.value)) || slot.value;
}

/** One slot's clause, `type 'value'`: in the English the row stores (the type's token), or in `render`'s language. */
function slotClause(slot: Slot, value: string, render: ApprovalSentenceRender | undefined): string {
  const word = APPROVER_TYPE_WORDS[slot.type];
  const english = interpolate(enMessages.approvalNoApproverSlot, { type: slot.type, value });
  if (!render) return english;
  const type = word ? render(approvalMessageKey(word), {}) : slot.type;
  return (type !== undefined ? render(approvalMessageKey('approvalNoApproverSlot'), { type, value }) : undefined)
    ?? english;
}

/**
 * What the literals on `slate` ask a member to hold, one clause per slot
 * (`position 'legal'`), or `undefined` when it holds none. [#36035] With
 * `positionLabel`, a position's value is the label it answers; with none, or
 * for a position it does not know, the position's name stands, which is the
 * English the row stores. With `render`, each clause and the separator are
 * the reader's language, the approver type named by its word there; a clause
 * the pack does not hold falls back to its English.
 */
export function noApproverWho(
  slate: readonly string[],
  positionLabel?: PositionLabelOf,
  render?: ApprovalSentenceRender,
): string | undefined {
  const clauses = slotsOf(slate).map((slot) => slotClause(slot, slotValue(slot, positionLabel), render));
  if (!clauses.length) return undefined;
  const separator = (render && render(approvalMessageKey('approvalNoApproverSlotSeparator'), {}))
    ?? enMessages.approvalNoApproverSlotSeparator;
  return clauses.join(separator);
}

/** [#36035] The position names a note's `slots` hold, each once; none for a note that stored `who`. */
export function noApproverPositions(note: Pick<NoApproverNote, 'slots'>): string[] {
  return slatePositions(note.slots ?? []);
}

/** Does `slate` name no person other than those in `people`, so no one else can decide it? */
export function namesNoOneBut(slate: readonly string[], ...people: readonly string[]): boolean {
  return !slateNamesAPerson(slate.filter((slot) => !people.includes(slot)));
}

/**
 * One slot of the submitter's notice as the messaging service fills it per
 * recipient: `type` the approver type's word as a key, and a position's
 * `value` its reader-language label as a key (`positions.<name>.label`)
 * falling back to `declaredLabel`, else the name.
 */
function slotParams(slot: Slot, declaredLabel: PositionLabelOf | undefined): {
  type: ApprovalScalarParam; value: ApprovalScalarParam;
} {
  const word = APPROVER_TYPE_WORDS[slot.type];
  const value = slotValue(slot, declaredLabel);
  return {
    type: word ? { key: approvalMessageKey(word), fallback: enMessages[word] } : slot.type,
    value: slot.type === 'position' ? { key: positionLabelKey(slot.value), fallback: value } : value,
  };
}

/**
 * [#36853] The slate as the messaging service's list param: each slot its
 * `approvalNoApproverSlot` clause with the slot's params, falling back to the
 * English clause the row stores, joined by the separator entry.
 */
function slotList(slots: readonly Slot[], declaredLabel: PositionLabelOf | undefined): ApprovalListParam {
  return {
    list: slots.map((slot) => ({
      key: approvalMessageKey('approvalNoApproverSlot'),
      params: slotParams(slot, declaredLabel),
      fallback: slotClause(slot, slotValue(slot, declaredLabel), undefined),
    })),
    separator: {
      key: approvalMessageKey('approvalNoApproverSlotSeparator'),
      fallback: enMessages.approvalNoApproverSlotSeparator,
    },
  };
}

/**
 * The submitter's notice body for the note: its catalog sentence and the
 * params the messaging service fills per recipient, at delivery
 * (`EmitInput.keyedText`).
 *
 * A hole there takes one text or one hole-free catalog key, so a sentence
 * composed from clauses cannot ride as a param. A slate of ONE slot is
 * therefore spelled inline, `approvalNoApproverHoldingSlot`: its `type` is
 * the approver type's word as a key, and a position's `value` is its
 * reader-language label as a key (`positions.<name>.label`, the key the
 * timeline reads) falling back to `declaredLabel`, else the name — the order
 * the timeline note names it in. [#36853] A slate of more slots rides
 * `approvalNoApproverHolding` with `who` the messaging service's list param:
 * one `approvalNoApproverSlot` per slot in the slate's order, each with the
 * same `type` / `value` params, joined by `approvalNoApproverSlotSeparator`,
 * so every slot reads in the recipient's language whatever the slate's size.
 * (The `approvalNoApproverHoldingSlots<n>` sentences #36463 spelled slates of
 * 2 to 8 slots with stay in the packs: notices already delivered carry those
 * keys and are rendered again at every inbox read.) A slate of more slots
 * than a list param takes (`APPROVAL_LIST_PARAM_MAX_ITEMS`) rides
 * `approvalNoApproverHolding` with `who` the English clauses joined, so the
 * emit is not refused and the submitter is still told. A note that stored
 * `who` keeps it as written.
 */
export function noApproverNotice(note: Pick<NoApproverNote, 'slots' | 'who'>, declaredLabel?: PositionLabelOf): {
  id: ApprovalMessageId; params: Record<string, ApprovalTextParam>;
} {
  const slots = note.slots ? slotsOf(note.slots) : [];
  if (slots.length === 1) {
    const { type, value } = slotParams(slots[0], declaredLabel);
    return { id: 'approvalNoApproverHoldingSlot', params: { type, value } };
  }
  if (slots.length > 1 && slots.length <= APPROVAL_LIST_PARAM_MAX_ITEMS) {
    return { id: 'approvalNoApproverHolding', params: { who: slotList(slots, declaredLabel) } };
  }
  const who = note.slots ? noApproverWho(note.slots, declaredLabel) : note.who;
  return who
    ? { id: 'approvalNoApproverHolding', params: { who } }
    : { id: 'approvalNoApprover', params: {} };
}

/**
 * The note's text. With no `render`, the English the row stores and the
 * refusal says; with one, the reader's language, or `undefined` when the pack
 * does not hold the sentence (the stored comment then stands).
 *
 * [#36035] With `positionLabel` too, a position the note's `slots` name is
 * named by the label it answers, as `adminRescueNoteText` names one, and each
 * slot's approver type by its word in the reader's pack. The stored English
 * keeps the name and the type's token: it is the audit text.
 */
export function noApproverNoteText(note: Pick<NoApproverNote, 'slots' | 'who' | 'place'>): string;
export function noApproverNoteText(
  note: Pick<NoApproverNote, 'slots' | 'who' | 'place'>,
  render: ApprovalSentenceRender,
  positionLabel?: PositionLabelOf,
): string | undefined;
export function noApproverNoteText(
  note: Pick<NoApproverNote, 'slots' | 'who' | 'place'>,
  render?: ApprovalSentenceRender,
  positionLabel?: PositionLabelOf,
): string | undefined {
  if (note.place) return render ? render(approvalMessageKey('approvalPlaceNotFilled'), {}) : enMessages.approvalPlaceNotFilled;
  const who = note.slots ? noApproverWho(note.slots, render ? positionLabel : undefined, render) : note.who;
  if (!who) return render ? render(approvalMessageKey('approvalNoApprover'), {}) : enMessages.approvalNoApprover;
  return render
    ? render(approvalMessageKey('approvalNoApproverHolding'), { who })
    : interpolate(enMessages.approvalNoApproverHolding, { who });
}

/**
 * The decision door's two refusals of a submitter's own approval, and
 * [#46497] its refusal of somebody the step's `excludeUsersInFields` names.
 */
export type SubmitterApprovalRefusal = 'excludeSubmitter' | 'override' | 'excludeUsers';

const REFUSAL_SENTENCE: Readonly<Record<SubmitterApprovalRefusal, ApprovalMessageId>> = {
  excludeSubmitter: 'approvalDecideRefusedSubmitterExcluded',
  override: 'approvalDecideRefusedOverrideOwnRequest',
  excludeUsers: 'approvalDecideRefusedUserExcluded',
};

/**
 * [#36463] The end user's half of the decision door's refusal of a
 * submitter's own approval: the text the thrown error carries as its
 * `userMessage` (`ApiErrorSchema.userMessage`, composed where it is produced,
 * in the request's language), beside a `message` that keeps its English for
 * the developer and the log.
 *
 * `refusal` names which refusal it is: `excludeSubmitter` (the step keeps its
 * submitter from approving) or `override` (the administrator override never
 * approves a request its actor submitted, maintainer ruling 2026-11-17,
 * option B), or `excludeUsers` (the step keeps this person from approving; the
 * text says no more, because the field that names them may not be theirs to
 * read). `noOneElseOn` is the slate when no one but the submitter is on
 * it: the remedy is then the no-approver sentence the timeline note names, a
 * position named by `positionLabel`; absent, the remedy names the approver
 * who decides it. With `render`, every sentence is the reader's language; a
 * pack that lacks one of them answers the whole text in English, never a
 * sentence of each.
 */
export function submitterRefusalUserMessage(
  refusal: SubmitterApprovalRefusal,
  noOneElseOn: readonly string[] | undefined,
  render?: ApprovalSentenceRender,
  positionLabel?: PositionLabelOf,
): string {
  const compose = (
    sentence: (id: ApprovalMessageId, params: Readonly<Record<string, string>>) => string | undefined,
    noApprover: () => string | undefined,
  ): string | undefined => {
    let remedy: string | undefined;
    if (noOneElseOn) {
      const named = noApprover();
      remedy = named === undefined || refusal !== 'override'
        ? named
        : sentence('approvalDecideRefusedOverrideWithdraw', { remedy: named });
    } else {
      remedy = sentence(
        refusal === 'override' ? 'approvalDecideRefusedOverrideAnotherApprover' : 'approvalDecideRefusedAnotherApprover',
        {},
      );
    }
    if (remedy === undefined) return undefined;
    return sentence(REFUSAL_SENTENCE[refusal], { remedy });
  };
  const inReader = render
    ? compose(
      (id, params) => render(approvalMessageKey(id), params),
      () => noApproverNoteText({ slots: noOneElseOn ?? [] }, render, positionLabel),
    )
    : undefined;
  return inReader ?? compose(
    (id, params) => interpolate(enMessages[id], params),
    () => noApproverNoteText({ who: noApproverWho(noOneElseOn ?? [], positionLabel) }),
  )!;
}

/**
 * The end user's half of the remind door's refusal inside the reminder
 * cool-down: the text the thrown `THROTTLED` error carries as its
 * `userMessage`, beside a `message` that keeps its English for the developer
 * and the log. It says a reminder was already sent and how long until the
 * next one is accepted.
 *
 * `waitMs` is the time left until then, which the caller computes from the
 * same cool-down and last reminder the throttle tested. It is worded in whole
 * minutes, rounded up so the wait it names is never too short: hours and
 * minutes from an hour on, minutes alone under one. With `render`, the reader's
 * language; a pack that lacks the sentence or the wait answers the whole text
 * in English, never a sentence of each.
 */
export function remindThrottledUserMessage(waitMs: number, render?: ApprovalSentenceRender): string {
  const total = Math.max(1, Math.ceil(waitMs / 60_000));
  const hours = Math.floor(total / 60);
  const minutes = total % 60;
  const wait: { id: ApprovalMessageId; params: Readonly<Record<string, string>> } = hours === 0
    ? { id: 'approvalRemindWaitMinutes', params: { minutes: String(minutes) } }
    : minutes === 0
      ? { id: 'approvalRemindWaitHours', params: { hours: String(hours) } }
      : { id: 'approvalRemindWaitHoursMinutes', params: { hours: String(hours), minutes: String(minutes) } };
  const compose = (
    sentence: (id: ApprovalMessageId, params: Readonly<Record<string, string>>) => string | undefined,
  ): string | undefined => {
    const worded = sentence(wait.id, wait.params);
    return worded === undefined ? undefined : sentence('approvalRemindThrottled', { wait: worded });
  };
  const inReader = render ? compose((id, params) => render(approvalMessageKey(id), params)) : undefined;
  return inReader ?? compose((id, params) => interpolate(enMessages[id], params))!;
}

function readNote(note: unknown): NoApproverNote | undefined {
  if (!note || typeof note !== 'object') return undefined;
  const { action_id, slots, who, place } = note as Record<string, unknown>;
  if (typeof action_id !== 'string' || !action_id) return undefined;
  if (place === true) return { action_id, place };
  if (slots !== undefined) {
    if (!Array.isArray(slots) || !slots.every((slot) => typeof slot === 'string')) return undefined;
    return slots.length ? { action_id, slots } : { action_id };
  }
  return typeof who === 'string' && who ? { action_id, who } : { action_id };
}

/**
 * The note a parsed node-config snapshot carries, or `undefined` when it
 * carries none or one this module did not write (the stored comment stands).
 */
export function noApproverNoteOf(snapshot: unknown): NoApproverNote | undefined {
  if (!snapshot || typeof snapshot !== 'object') return undefined;
  return readNote((snapshot as Record<string, unknown>)[NO_APPROVER_NOTE_SNAPSHOT_KEY]);
}

/** {@link noApproverNoteOf} and the ones it came after, the latest first. */
export function noApproverNotesOf(snapshot: unknown): NoApproverNote[] {
  const note = noApproverNoteOf(snapshot);
  if (!note) return [];
  const { earlier } = (snapshot as Record<string, { earlier?: unknown }>)[NO_APPROVER_NOTE_SNAPSHOT_KEY]!;
  return [note, ...(Array.isArray(earlier) ? earlier.flatMap((one) => readNote(one) ?? []) : [])];
}
