// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The end user's half of the reassign door's refusal of a target that hands
 * the request back to its submitter (`assertReassignTargetIsNotSubmitter` in
 * `approval-service.ts`): the text the thrown `VALIDATION_FAILED` error carries
 * as its `userMessage` (`ApiErrorSchema.userMessage`, which the approvals REST
 * door carries to the wire and the console shows as written), beside a
 * `message` that keeps its English, the target's address included, for the
 * developer and the log. The decide and remind refusals ride the same channel
 * (`no-approver-note.ts`).
 *
 * It names the submitter by their display name, never by an id or an
 * address: an administrator picks a person in a picker and is refused about a
 * person. It says why (the step keeps its submitter from approving their own
 * request, or the administrator override never hands a request to the person
 * who submitted it) and what to do: choose someone else.
 */

import { approvalMessageKey, interpolate } from './approval-notification-text.js';
import type { ApprovalSentenceRender } from './admin-rescue-note.js';
import { enMessages, type ApprovalMessageId } from './translations/messages.js';

/**
 * Which refusal it is: `excludeSubmitter` (the step sets `excludeSubmitter`),
 * `override` (a reassign made through the administrator override, by someone
 * other than the submitter), `overrideOwnRequest` (the override actor IS the
 * submitter, so the refusal speaks to them).
 */
export type ReassignSubmitterRefusal = 'excludeSubmitter' | 'override' | 'overrideOwnRequest';

const SENTENCE: Readonly<Record<ReassignSubmitterRefusal, { person: ApprovalMessageId; position: ApprovalMessageId }>> = {
  excludeSubmitter: {
    person: 'approvalReassignRefusedSubmitterExcluded',
    position: 'approvalReassignRefusedSubmitterExcludedPosition',
  },
  override: {
    person: 'approvalReassignRefusedOverride',
    position: 'approvalReassignRefusedOverridePosition',
  },
  overrideOwnRequest: {
    person: 'approvalReassignRefusedOverrideOwnRequest',
    position: 'approvalReassignRefusedOverrideOwnRequestPosition',
  },
};

/**
 * The refusal's `userMessage`.
 *
 * `position` is the position the target addresses, named by its label where
 * one is known; absent, the target names a person. `submitterName` is the
 * submitter's display name; absent (the name could not be read), the sentence
 * says "the submitter" and names no one, never the id. With `render`, the
 * reader's language; a pack that lacks one of the sentences answers the whole
 * text in English, never a sentence of each.
 */
export function reassignSubmitterRefusalUserMessage(
  refusal: ReassignSubmitterRefusal,
  target: { position?: string },
  submitterName: string | undefined,
  render?: ApprovalSentenceRender,
): string {
  const id = target.position !== undefined ? SENTENCE[refusal].position : SENTENCE[refusal].person;
  const compose = (
    sentence: (id: ApprovalMessageId, params: Readonly<Record<string, string>>) => string | undefined,
  ): string | undefined => {
    const submitter = submitterName
      ? sentence('approvalReassignSubmitterNamed', { person: submitterName })
      : sentence('approvalReassignSubmitterUnnamed', {});
    if (submitter === undefined) return undefined;
    return sentence(id, { submitter, ...(target.position !== undefined ? { position: target.position } : {}) });
  };
  const inReader = render ? compose((key, params) => render(approvalMessageKey(key), params)) : undefined;
  return inReader ?? compose((key, params) => interpolate(enMessages[key], params))!;
}

/**
 * The end user's half of the reassign door's refusal of a target already
 * pending on the request's step (`reassign` in `approval-service.ts`): the
 * thrown `VALIDATION_FAILED` error's `userMessage`, beside a `message` that
 * keeps its English, the target's address included, for the developer and
 * the log.
 *
 * `target.position` is the label of the position the target addresses;
 * absent, the target names a person, and `target.person` is that person's
 * display name. With neither (no name could be read, or the target is an
 * address that names no person or position), the sentence says "the person
 * you chose" and names no one, never the id or the address. With `render`,
 * the reader's language; a pack that lacks the sentence answers it in English.
 */
export function reassignAlreadyPendingUserMessage(
  target: { person?: string; position?: string },
  render?: ApprovalSentenceRender,
): string {
  const [id, params]: [ApprovalMessageId, Record<string, string>] = target.position !== undefined
    ? ['approvalReassignRefusedAlreadyPendingPosition', { position: target.position }]
    : target.person
      ? ['approvalReassignRefusedAlreadyPending', { person: target.person }]
      : ['approvalReassignRefusedAlreadyPendingUnnamed', {}];
  return (render ? render(approvalMessageKey(id), params) : undefined) ?? interpolate(enMessages[id], params);
}

/**
 * [#46497] The end user's half of the reassign door's refusal of a target the
 * step's `excludeUsersInFields` keeps from approving, in the shape of
 * {@link reassignAlreadyPendingUserMessage}: `target.position` is the label of
 * a position only such people hold, else `target.person` the person's display
 * name, else neither. It does not say which field names them.
 */
export function reassignUserExcludedUserMessage(
  target: { person?: string; position?: string },
  render?: ApprovalSentenceRender,
): string {
  const [id, params]: [ApprovalMessageId, Record<string, string>] = target.position !== undefined
    ? ['approvalReassignRefusedUserExcludedPosition', { position: target.position }]
    : target.person
      ? ['approvalReassignRefusedUserExcluded', { person: target.person }]
      : ['approvalReassignRefusedUserExcludedUnnamed', {}];
  return (render ? render(approvalMessageKey(id), params) : undefined) ?? interpolate(enMessages[id], params);
}

/**
 * [#48053] The refusal of a reassign that names, as `from`, somebody who is
 * not waiting on the request: the list changed after the caller read it. Its
 * English `message` keeps the address, for the developer and the log; its
 * `userMessage` names no one, in the shape of
 * {@link reassignAlreadyPendingUserMessage}.
 */
export function reassignFromNotPendingRefusal(
  from: string, render?: ApprovalSentenceRender,
): Error & { userMessage: string } {
  const id: ApprovalMessageId = 'approvalReassignRefusedFromNotPending';
  return Object.assign(
    new Error(
      `INVALID_STATE: '${from}' is not waiting on this request, and nothing was changed: its approvers may have changed. `
      + 'Reload it and name one who is waiting, or leave `from` out to hand over the whole request',
    ),
    { userMessage: (render ? render(approvalMessageKey(id), {}) : undefined) ?? interpolate(enMessages[id], {}) },
  );
}

/**
 * [#48274] The refusal of a reassign whose stated hand-over no longer fits the
 * request: its approvers changed after the caller read them
 * (`approval-service/stated-hand-over.ts`). It names no one.
 */
export function reassignListChangedRefusal(render?: ApprovalSentenceRender): Error & { userMessage: string } {
  const id: ApprovalMessageId = 'approvalReassignRefusedListChanged';
  return Object.assign(
    new Error(
      'INVALID_STATE: the approvers waiting on this request are not the ones this hand-over was made for, and nothing '
      + 'was changed. Reload it and choose again',
    ),
    { userMessage: (render ? render(approvalMessageKey(id), {}) : undefined) ?? interpolate(enMessages[id], {}) },
  );
}
