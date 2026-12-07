// Copyright (c) 2025 ObjectStack. Licensed under the Apache-2.0 license.

// Who acts: the system context this service reads and writes under, and the
// helpers that read the acting person off an execution context and test them
// against a request's submitter or a slate. A leaf module: it imports nothing
// from `../approval-service.ts`.

import type { ExecutionContext } from '@objectstack/spec/kernel';
import { decisionDelegationOf, type ApprovalDecisionDelegation } from './decision-delegation.js';

/**
 * System-elevated context for this service's own metadata reads and writes.
 *
 * [#7135] Typed as the full envelope so it is passed AS ITSELF. It used to be
 * declared `as const` and forced through `as unknown as
 * SharingExecutionContext` at the three sites that handed it to a CONTRACT
 * method — a double cast on an enforcement input, which switches checking off
 * for the whole argument rather than for the readonly-array mismatch that
 * provoked it.
 */
export const SYSTEM_CTX: ExecutionContext = { isSystem: true, positions: [], permissions: [] };

/**
 * Who is acting, for the purpose of a data write made on their behalf (#3783).
 *
 * Reads the AUTHENTICATED principal off the execution context — deliberately not
 * `input.actorId`. When this was written the two could still disagree: every
 * public entrypoint took `actorId` from the request body (`body.actorId ??
 * context.userId`, see the REST approval routes) and the service only checked
 * that it named a pending approver, never that it was the caller. That was
 * called tolerable on an audit row — but the same unchecked value was the
 * authorization key, so it was in fact impersonation, and #3800 closed it:
 * {@link ApprovalService.resolveActor} now pins the actor to an identity the
 * server can prove belongs to the caller. This helper stays the separate,
 * stricter answer for a DATA WRITE, which wants the bare human id and never a
 * `type:value` slot literal or a machine sentinel.
 *
 * A caller holding a trustworthy actor with no session behind it — the ADR-0043
 * action link, whose token cryptographically binds exactly one approver — puts
 * that actor ON the context instead of relying on this.
 *
 * `null` for a machine caller (the SLA sweep passes {@link SYSTEM_CTX}), so a
 * reserved sentinel like {@link SLA_ACTOR_ID} can never surface as a `userId`.
 */
export function actingUserId(context: ExecutionContext | undefined): string | null {
  const userId = context?.userId;
  return typeof userId === 'string' && userId ? userId : null;
}

/**
 * The administrator a request's context names as impersonating its user — the
 * session-resolved, attribution-only `ExecutionContext.impersonatedBy` — as a
 * non-blank string, or `undefined`. Never read off a caller's input.
 */
export function impersonatorOf(context: ExecutionContext | undefined): string | undefined {
  const by = context?.impersonatedBy;
  if (typeof by !== 'string') return undefined;
  const trimmed = by.trim();
  return trimmed ? trimmed : undefined;
}

/**
 * [ADR-0090 D10] The delegation members of a signal a door already built or
 * journalled, as a fresh {@link ApprovalDecisionDelegation}: the delegator,
 * the client when named, and the ceiling (empty when absent).
 */
export function delegationMembersOf(signal: Partial<ApprovalDecisionDelegation>): Partial<ApprovalDecisionDelegation> {
  return decisionDelegationOf(signal as unknown as ExecutionContext) ?? {};
}

/**
 * The PERSON an action records (ADR-0118 D1): a `sys_user` id, or `null` —
 * never the slot the action took (that is `acted_as`), never an address the
 * caller named, and never a machine sentinel. It is the one value written to
 * `sys_approval_action.actor_id` and the one actor `notify` forwards to
 * `sys_notification.actor_id`; both are `sys_user` lookups, and a non-id in
 * one drops the row from every join on it, silently.
 *
 * It is the user the CONTEXT vouches for: the session's user, or — on the
 * ADR-0043 action link, which authenticates by its single-use token — the
 * account `redeemActionToken` resolved the token's slot to. A named address
 * (`position:<p>`, an email) proves only that the caller may act under it
 * (`resolveActor`); it never named the person, and recording it as though it
 * did left the decider on no record at all — measured on a booted app, not one
 * of the rows a position-slot decision writes named them (#21411).
 *
 * A system context that vouches for nobody records nobody, whatever actor it
 * names — the SLA sweep's {@link SLA_ACTOR_ID} and the dead-run sweep
 * included. A machine has no `sys_user` id; what it did is the row's kind.
 */
export function recordedActor(context: ExecutionContext | undefined): string | null {
  return actingUserId(context);
}

/**
 * Is `actorId` the submitter of request row `raw`? The one test the
 * submitter's doors — `recall`, `remind`, `resubmit` — admit a caller by.
 *
 * A request with no submitter (a run whose trigger resolved no user stamps
 * `submitter_id` null) has no one to be: the answer is `false` for every
 * actor, ⛔ never `true` for all. Each door's other arms are unchanged — a
 * system context, and the #3424 override actor, wherever that door admits
 * them — so such a request is recalled, reminded or resubmitted only by them.
 * Being able to READ a request (a pending approver, a record reader) grants no
 * right over it.
 */
export function actsAsSubmitter(raw: { submitter_id?: unknown }, actorId: unknown): boolean {
  const submitter = raw?.submitter_id == null ? '' : String(raw.submitter_id);
  return submitter !== '' && submitter === String(actorId ?? '');
}

/**
 * [Maintainer ruling 2026-11-17, option B] Is request row `raw` the own
 * request of `person` — the user the context vouches for
 * ({@link recordedActor})? The one test behind `decideNode`'s refusal of an
 * override approval and `viewer.can_override_approve`, so the door and the
 * flag cannot disagree about whose request it is.
 *
 * A context that vouches for nobody (the SLA sweep, a bare system call) owns
 * no request, and a request with no submitter is no one's own: both answer
 * `false`, as {@link actsAsSubmitter} does.
 */
export function overrideApprovesOwnRequest(raw: { submitter_id?: unknown }, person: string | null): boolean {
  return person !== null && actsAsSubmitter(raw, person);
}

/**
 * [Maintainer ruling 2026-11-17, option B] Does `slots` hold `address`? A
 * user id or a `type:value` literal is matched exactly, as a slate stores it;
 * an email in any letter case, the way `resolveActor` admits a named email
 * (`callerHasEmail`) — so a reassign check that keeps the submitter off a slot
 * refuses every spelling of their address that the decision door would let
 * them act under.
 */
export function slotsName(slots: readonly string[], address: string): boolean {
  if (slots.includes(address)) return true;
  if (!address.includes('@')) return false;
  const folded = address.toLowerCase();
  return slots.some((slot) => slot.includes('@') && slot.toLowerCase() === folded);
}
