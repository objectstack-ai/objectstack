// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

// Which person an e-mail address names. A slot can be stored as an address (a
// `user` approver authored as one), and an address a user holds names that
// person: the membership rule asks about them there as it does where the slot
// stores their id. A module of the service: it imports nothing from
// `../approval-service.ts` and declares no execution context of its own; its
// reads are the system's, made with the one system context the host hands it.

import type { EngineQueryOptions } from '@objectstack/spec/data';
import { isObjectAbsentError } from '@objectstack/types';
import { MEMBER_SCREEN_READ_LIMIT } from './approver-directory.js';
import { peopleOutsideOrganization, type CurrentMembersDeps } from './current-members.js';

/** Is `value` an e-mail address, and not an id or a `kind:value` literal? */
export function isEmailAddress(value: string): boolean {
  return value.includes('@') && !value.includes(':');
}

/**
 * The `sys_user` ids holding each of `addresses`, keyed by the address as
 * given; an address no user holds has no entry. Read as written and in the
 * lower case accounts are stored in, in one read for all of them. A store
 * without `sys_user` holds no user; any other failed read throws.
 */
export async function holdersOfAddresses(
  deps: CurrentMembersDeps,
  addresses: Iterable<string>,
): Promise<ReadonlyMap<string, readonly string[]>> {
  const asked = [...new Set([...addresses].filter(isEmailAddress))];
  const out = new Map<string, readonly string[]>();
  if (!asked.length) return out;
  const spellings = [...new Set(asked.flatMap((a) => [a, a.toLowerCase()]))];
  let rows: unknown;
  try {
    rows = await deps.engine.find('sys_user', {
      where: { email: spellings.length === 1 ? spellings[0] : { $in: spellings } },
      fields: ['id', 'email'],
      limit: MEMBER_SCREEN_READ_LIMIT,
      context: deps.systemContext,
    } satisfies EngineQueryOptions);
  } catch (err) {
    if (isObjectAbsentError(err, 'sys_user')) return out;
    throw err;
  }
  const holders = new Map<string, string[]>();
  for (const row of (Array.isArray(rows) ? rows : []) as Array<Record<string, unknown>>) {
    const id = String(row?.id ?? '');
    const email = String(row?.email ?? '').toLowerCase();
    if (!id || !email) continue;
    holders.set(email, [...(holders.get(email) ?? []), id]);
  }
  for (const address of asked) {
    const held = holders.get(address.toLowerCase());
    if (held) out.set(address, held);
  }
  return out;
}

/**
 * [ADR-0093 D8.1, as amended] The addresses of `audience` a notice about a
 * request of `organizationId` is not sent to: each one a user holds, where no
 * one holding it is a current member of that organization
 * ({@link peopleOutsideOrganization}, which also says who is not judged). A
 * recipient stored as an id is judged by the messaging service, whose own
 * filter keeps an address: this is that question for the address a person
 * holds. An address nobody holds is no person's, so it stays.
 *
 * What could not be read is answered as the messaging service answers it, by
 * not sending: every address asked about, or every one found to be a person's.
 * Logged, and never thrown, as every notice is best-effort.
 */
export async function addressesOutsideOrganization(
  deps: CurrentMembersDeps,
  audience: readonly string[],
  organizationId: string | undefined,
): Promise<ReadonlySet<string>> {
  const addresses = organizationId ? audience.filter(isEmailAddress) : [];
  if (!addresses.length) return new Set();
  let unread: readonly string[] = addresses;
  try {
    const holders = await holdersOfAddresses(deps, addresses);
    unread = [...holders.keys()];
    if (!holders.size) return new Set();
    const outside = await peopleOutsideOrganization(deps, [...holders.values()].flat(), organizationId, 'throw');
    return new Set(unread.filter((address) => holders.get(address)!.every((person) => outside.has(person))));
  } catch (err) {
    deps.logger?.warn?.(
      '[approvals] whether the people behind the e-mail addresses of a notice are members of the request\'s '
      + 'organization could not be read, so the notice is not sent to those addresses. Fix the read (see error).',
      { requestOrganizationId: organizationId, addresses: unread.length, error: err instanceof Error ? err.message : String(err) },
    );
    return new Set(unread);
  }
}
