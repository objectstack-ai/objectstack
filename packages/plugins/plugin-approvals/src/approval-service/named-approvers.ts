// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

// Who beside its asked approvers may act on a waiting request of a step.
//
//  - `namedApproversOnly: true` (#47665) closes every way around the people the
//    step names: an administrator without a place may not decide or recall the
//    request and may reassign it only while nobody on the step can decide it
//    ({@link someoneCanDecide}), to another person; an approver may not hand
//    their place on; the submitter may not recall it. The system itself is not
//    held by it. Where the step finds nobody and its `onEmptyApprovers` route
//    leads to the organization's administrators, they are asked to hand the
//    request on and may not decide it ({@link handingOnOf}).
//  - `standbyApprovers` (#47725) are people who may decide the request without
//    being asked. They are resolved as the request opens, kept in its config
//    snapshot ({@link STANDBY_SNAPSHOT_KEY}) and listed in the approver index
//    under an address of their own ({@link standbyEntry}).
//
// ⛔ A stand-by approver is never put in `pending_approvers`: everything that
// asks whom a request waits on reads that column. The index entry carries a
// prefix for the same reason: a reader that asks for the requests waiting on
// somebody compares whole addresses, so it cannot match one by forgetting a
// filter.
//
// Both are read from the request's opening snapshot, so a change of the flow
// reaches the requests that open after it.
//
// A module of the service: it imports nothing from `../approval-service.ts`
// and declares no execution context of its own.

import { isUserBanInForce, USER_BAN_FIELDS } from '@objectstack/core';
import type { EngineQueryOptions } from '@objectstack/spec/data';
import { isObjectAbsentError } from '@objectstack/types';
import type { ApprovalSentenceRender } from '../admin-rescue-note.js';
import { approvalMessageKey } from '../approval-notification-text.js';
import { addressedPosition, isPlatformAdminAddress } from '../approver-address.js';
import { enMessages, type ApprovalMessageId } from '../translations/messages.js';
import { holdsNoMembership, peopleOutsideOrganization, type CurrentMembersDeps } from './current-members.js';
import { giveUpPlaces, type SlotSnapshot } from './approver-groups.js';
import { excludedUserIdsOf } from './excluded-users.js';
import { parseJson } from './parse-json.js';
import { holdersOfAddresses, isEmailAddress } from './person-address.js';
import { pendingSlateOf, stepExcludesSubmitter } from './rows.js';

/** The member of a request's config snapshot that holds its stand-by approvers' addresses. Only the open path writes it. */
export const STANDBY_SNAPSHOT_KEY = '__standbyApprovers';

const STANDBY_ENTRY_PREFIX = 'standby:';

/**
 * The member of a request's config snapshot that holds the administrators who
 * are on its slate to hand it on and not to decide it. Written only for a step
 * with `namedApproversOnly`, by the open path and the later look-up, and taken
 * out as the request is handed on.
 */
export const HANDING_ON_SNAPSHOT_KEY = '__handingOn';

type StoredRequest = Record<string, unknown> | null | undefined;

/** Is the decision on this waiting request left to the approvers its step names? */
export function namedApproversOnly(raw: StoredRequest): boolean {
  if (String(raw?.status ?? 'pending') !== 'pending') return false;
  return parseJson<{ namedApproversOnly?: unknown } | null>(raw?.node_config_json, null)?.namedApproversOnly === true;
}

/** The addresses of the people who may decide the request without being asked. */
export function standbySlateOf(raw: StoredRequest): string[] {
  const kept = parseJson<Record<string, unknown> | null>(raw?.node_config_json, null)?.[STANDBY_SNAPSHOT_KEY];
  return Array.isArray(kept) ? kept.map(String).filter(Boolean) : [];
}

/** Who of the waiting request's slate is on it to hand it on: they decide nothing. */
export function handingOnOf(raw: StoredRequest): string[] {
  const kept = parseJson<Record<string, unknown> | null>(raw?.node_config_json, null)?.[HANDING_ON_SNAPSHOT_KEY];
  if (!Array.isArray(kept) || !kept.length) return [];
  return pendingSlateOf(raw).filter((slot) => kept.includes(slot));
}

/** The waiting request's slate without those who may only hand it on: what a decision is asked of. */
export function decidingSlateOf(raw: StoredRequest): string[] {
  const handingOn = handingOnOf(raw);
  return handingOn.length ? pendingSlateOf(raw).filter((slot) => !handingOn.includes(slot)) : pendingSlateOf(raw);
}

/**
 * The stored config snapshot `json` once `to` is handed a place: they decide
 * it. Everybody else who is on the slate to hand the request on stays so.
 *
 * One person is on the slate either to decide or to hand on, never both. So
 * where `to` was there to hand on a place that is not among those handed over
 * (`keepsPlace` false), that place is left to the others who stand in for it,
 * or open until somebody is handed it. A place stays open only on a request
 * that keeps how many approvals it asks (`excluded-places.ts`), as one that
 * opens with people standing in for a part of it does. Where they stand in for
 * all of the step, each of them holds the same places, so none is lost.
 */
export function withReceiverDeciding(json: unknown, to: string, keepsPlace: boolean): string | undefined {
  const snapshot = parseJson<Record<string, unknown> | null>(json, null);
  const handingOn = snapshot?.[HANDING_ON_SNAPSHOT_KEY];
  if (!Array.isArray(handingOn) || !handingOn.includes(to)) return undefined;
  if (!keepsPlace) giveUpPlaces(snapshot as SlotSnapshot, to);
  return JSON.stringify({ ...snapshot, [HANDING_ON_SNAPSHOT_KEY]: handingOn.filter((slot) => slot !== to) });
}

/** How the approver index lists a stand-by approver's `address`. */
export const standbyEntry = (address: string): string => `${STANDBY_ENTRY_PREFIX}${address}`;

/** The address an entry of the approver index names, a stand-by approver's or not. */
export const addressOfEntry = (entry: string): string =>
  (entry.startsWith(STANDBY_ENTRY_PREFIX) ? entry.slice(STANDBY_ENTRY_PREFIX.length) : entry);

/** What the approver index holds for a waiting request: its slate, and its stand-by approvers under their own addresses. */
export const indexEntriesOf = (raw: StoredRequest): string[] => [...pendingSlateOf(raw), ...standbySlateOf(raw).map(standbyEntry)];

interface DecidersDeps extends CurrentMembersDeps {
  /** Who holds `position` for this request, by the company of its record. A failed read throws. */
  readonly holdersOfPosition: (position: string) => Promise<readonly string[]>;
  readonly nowMs: number;
}

/**
 * Can anybody in `slots`, the slate that decides and the stand-by approvers
 * unless named, still decide the waiting request `raw`? Some place is held by an account that
 *
 *  - exists, and no ban on it is in force;
 *  - is a current member of the request's organization, or of any where the
 *    request names none (`peopleOutsideOrganization` and `holdsNoMembership`
 *    say who is not judged);
 *  - is not kept out by `excludeSubmitter` or `excludeUsersInFields`.
 *
 * The platform administrators' slot counts as held: the deployment always has
 * that standing to give, and the slot is theirs to take. Any other `kind:value`
 * address but a position's is one nobody acts under.
 *
 * ⛔ A failed read throws, and the caller must not take it for "nobody": that
 * answer lets an administrator put somebody else in the approvers' place.
 */
export async function someoneCanDecide(
  deps: DecidersDeps, raw: Record<string, unknown>, slots: readonly string[] = [...new Set([...decidingSlateOf(raw), ...standbySlateOf(raw)])],
): Promise<boolean> {
  if (slots.some(isPlatformAdminAddress)) return true;
  const people = new Set(slots.filter((slot) => !slot.includes(':') && !isEmailAddress(slot)));
  for (const held of (await holdersOfAddresses(deps, slots)).values()) for (const id of held) people.add(id);
  for (const slot of slots) {
    const position = addressedPosition(slot);
    if (position !== undefined) for (const id of await deps.holdersOfPosition(position)) people.add(id);
  }
  for (const id of excludedUserIdsOf(raw)) people.delete(id);
  if (stepExcludesSubmitter(raw)) people.delete(String(raw.submitter_id ?? ''));

  const active = await activeAccounts(deps, [...people]);
  if (!active.length) return false;
  const organizationId = raw.organization_id ? String(raw.organization_id) : null;
  if (organizationId) return (await peopleOutsideOrganization(deps, active, organizationId, 'throw')).size < active.length;
  for (const id of active) if (!await holdsNoMembership(deps, id)) return true;
  return false;
}

/** Those of `ids` that are accounts with no ban in force. A store without `sys_user` keeps no accounts to judge by. */
async function activeAccounts(deps: DecidersDeps, ids: readonly string[]): Promise<string[]> {
  const active: string[] = [];
  const PAGE = 200;
  for (let at = 0; at < ids.length; at += PAGE) {
    const asked = ids.slice(at, at + PAGE);
    let rows: unknown;
    try {
      rows = await deps.engine.find('sys_user', {
        where: { id: { $in: asked } }, fields: ['id', ...USER_BAN_FIELDS], limit: asked.length, context: deps.systemContext,
      } satisfies EngineQueryOptions);
    } catch (err) {
      if (isObjectAbsentError(err, 'sys_user')) return [...ids];
      throw err;
    }
    for (const row of (Array.isArray(rows) ? rows : []) as Array<Record<string, unknown>>) {
      if (row?.id != null && !isUserBanInForce(row, deps.nowMs)) active.push(String(row.id));
    }
  }
  return active;
}

/**
 * A refusal of this rule: the English for the developer and the log, and beside
 * it the end user's half in their language as the error's `userMessage`, which
 * the approvals REST door carries to the wire.
 */
export function namedApproversRefusal(
  message: string,
  sentence: Extract<ApprovalMessageId, 'approvalNamedApproversOnly' | 'approvalNamedApproversUnread' | 'approvalReassignRefusedToSelf'>,
  render: ApprovalSentenceRender | undefined,
): Error {
  return Object.assign(new Error(message), {
    userMessage: render?.(approvalMessageKey(sentence), {}) ?? enMessages[sentence],
  });
}

/** What a caller may do on a waiting request by these two rules, for the served `viewer` block. */
export interface NamedApproverFacts {
  readonly namedOnly: boolean;
  /** They may approve and reject it as a stand-by approver, holding no asked place on it. */
  readonly standby: boolean;
  /** Somebody who may hand it on because nobody on the step can decide it. */
  readonly rescue: boolean;
}

export const NO_NAMED_APPROVER_FACTS: NamedApproverFacts = { namedOnly: false, standby: false, rescue: false };
