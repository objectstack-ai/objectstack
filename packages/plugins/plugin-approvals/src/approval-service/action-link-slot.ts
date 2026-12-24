// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

// Whether an action link may be issued for, and decide on, a slot. A link has
// no session: it decides as the person its slot names, so everything a session
// is asked is asked of that person here, once, for the issue, the confirm page
// and the redemption alike. A module of the service: it imports nothing from
// `../approval-service.ts` and declares no execution context of its own; its
// reads are the system's, made with the one system context the host hands it.

import { isUserBanInForce, USER_BAN_FIELDS } from '@objectstack/core';
import type { EngineQueryOptions } from '@objectstack/spec/data';
import { isObjectAbsentError } from '@objectstack/types';
import {
  deploymentKeepsMemberships,
  holdsNoMembership,
  peopleOutsideOrganization,
  type CurrentMembersDeps,
} from './current-members.js';
import { holdersOfAddresses, isEmailAddress } from './person-address.js';

/**
 * The person a link's slot names, or `null` when it names none:
 *
 *  - a `kind:value` address (a position, the platform administrators' slot)
 *    names whoever holds it, and no one person;
 *  - an e-mail address names the ONE account holding it, and nobody when none
 *    does or more than one;
 *  - anything else is a user id.
 *
 * A failed directory read throws.
 */
export async function personOfLinkSlot(deps: CurrentMembersDeps, slot: string): Promise<string | null> {
  if (!slot || slot.includes(':')) return null;
  if (!isEmailAddress(slot)) return slot;
  const holders = (await holdersOfAddresses(deps, [slot])).get(slot) ?? [];
  return holders.length === 1 ? holders[0] : null;
}

/**
 * May a link be issued for `slot`, and may one that names it decide, on a
 * request of `organizationId`?
 *
 *  - The slot names a person: one who is not banned now (`isUserBanInForce`, the
 *    one predicate every credential is refused with), and who is a member of
 *    the request's organization ({@link peopleOutsideOrganization}, which also
 *    says who is not judged), or of any where the request names none
 *    ({@link holdsNoMembership}).
 *  - The slot is an e-mail address no account answers for: nobody's
 *    membership, so only in a deployment that keeps none.
 *  - The slot is a `kind:value` address: never. Whoever holds it decides
 *    signed in, as themselves.
 *
 * A failed read is thrown, so an unreadable directory admits nobody and the
 * link stays live.
 */
export async function linkMayDecideFor(
  deps: CurrentMembersDeps,
  slot: string,
  organizationId: string | null | undefined,
  nowMs: number,
): Promise<boolean> {
  const person = await personOfLinkSlot(deps, slot);
  if (person === null) return isEmailAddress(slot) && !await deploymentKeepsMemberships(deps);
  if (await isBanned(deps, person, nowMs)) return false;
  if (!organizationId) return !await holdsNoMembership(deps, person);
  return !(await peopleOutsideOrganization(deps, [person], organizationId, 'throw')).has(person);
}

/** Does a ban on `userId` hold? A store without `sys_user` holds no ban. */
async function isBanned(deps: CurrentMembersDeps, userId: string, nowMs: number): Promise<boolean> {
  try {
    const rows = await deps.engine.find('sys_user', {
      where: { id: userId }, fields: [...USER_BAN_FIELDS], limit: 1, context: deps.systemContext,
    } satisfies EngineQueryOptions);
    return isUserBanInForce(Array.isArray(rows) ? rows[0] : undefined, nowMs);
  } catch (err) {
    if (isObjectAbsentError(err, 'sys_user')) return false;
    throw err;
  }
}
