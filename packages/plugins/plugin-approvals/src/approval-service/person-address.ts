// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

// Which person an e-mail address names. A slot can be stored as an address (a
// `user` approver authored as one), and an address a user holds names that
// person: the membership rule asks about them there as it does where the slot
// stores their id. A module of the service: it imports nothing from
// `../approval-service.ts` and declares no execution context of its own; its
// reads are the system's, made with the one system context the host hands it.

import { foldAsciiCase, type EngineQueryOptions } from '@objectstack/spec/data';
import { isObjectAbsentError } from '@objectstack/types';
import { MEMBER_SCREEN_READ_LIMIT } from './approver-directory.js';
import { peopleOutsideOrganization, type CurrentMembersDeps } from './current-members.js';

/** Is `value` an e-mail address, and not an id or a `kind:value` literal? */
export function isEmailAddress(value: string): boolean {
  return value.includes('@') && !value.includes(':');
}

/** The account an address names: its id, and its address in the account's own spelling. */
export interface AddressedAccount {
  readonly id: string;
  readonly email: string;
}

/**
 * The accounts the address `written` can mean, spaces around it aside. The one
 * look-up behind every slot written from an address: a `user`, `field` or
 * `expression` approver, a fallback approver, an out-of-office delegate, a
 * reassign target and an escalation's `escalateTo`.
 *
 *  - The account spelled exactly as written is the one meant: that one alone.
 *    The text decides, not the store's comparison, which may take other text
 *    for equal.
 *  - Otherwise letter case is ignored (ASCII letters, the fold every driver
 *    answers `$icontains` with): every account carrying the address so read.
 *    More than one, and the address names NONE of them: nobody is picked
 *    ({@link accountOfAddress}).
 *
 * A failed read throws.
 */
export async function accountsOfAddress(deps: CurrentMembersDeps, written: string): Promise<AddressedAccount[]> {
  const address = written.trim();
  if (!isEmailAddress(address)) return [];
  const found = await accountsWhere(deps, address, MEMBER_SCREEN_READ_LIMIT);
  const exact = found.find((account) => account.email === address);
  if (exact) return [exact];
  // A store that compares without regard to case has answered already.
  const alike = found.filter((account) => sameButForCase(account.email, address));
  return alike.length ? alike : accountsAlike(deps, address);
}

/** Every account carrying `address` in some letter case. */
async function accountsAlike(deps: CurrentMembersDeps, address: string): Promise<AddressedAccount[]> {
  return (await accountsWhere(deps, { $icontains: address }, MEMBER_SCREEN_READ_LIMIT))
    .filter((account) => sameButForCase(account.email, address));
}

/** The same address, letter case aside: the fold `$icontains` has, so every store gives one answer. */
function sameButForCase(a: string, b: string): boolean {
  return foldAsciiCase(a) === foldAsciiCase(b);
}

/**
 * The ONE account `address` names, or `undefined` when it names none
 * ({@link accountsOfAddress}). Whoever stores the slot stores the answer's
 * `email`: the inbox, a decision and every other reader compare a slot by
 * exact text (`actingAddresses`, `approver-address.ts`).
 */
export async function accountOfAddress(deps: CurrentMembersDeps, address: string): Promise<AddressedAccount | undefined> {
  const accounts = await accountsOfAddress(deps, address);
  return accounts.length === 1 ? accounts[0] : undefined;
}

/**
 * The account `address` names, by its id or by an e-mail address
 * ({@link accountOfAddress}); `undefined` where it names none. A `kind:value`
 * address names no account. An id is the one spelled exactly as written: the
 * text decides, not the store's comparison. A failed read throws.
 */
export async function accountNamedBy(deps: CurrentMembersDeps, address: string): Promise<AddressedAccount | undefined> {
  const named = address.trim();
  if (!named || named.includes(':')) return undefined;
  return isEmailAddress(named)
    ? accountOfAddress(deps, named)
    : (await accountsBy(deps, { id: named }, MEMBER_SCREEN_READ_LIMIT)).find((account) => account.id === named);
}

/** The accounts whose `email` answers `email`, an exact value or an operator. */
function accountsWhere(
  deps: CurrentMembersDeps,
  email: string | { $in: string[] } | { $icontains: string },
  limit: number,
): Promise<AddressedAccount[]> {
  return accountsBy(deps, { email }, limit);
}

/** The accounts that answer `where`. */
async function accountsBy(
  deps: CurrentMembersDeps,
  where: { id: string } | { email: string | { $in: string[] } | { $icontains: string } },
  limit: number,
): Promise<AddressedAccount[]> {
  const rows = await deps.engine.find('sys_user', {
    where, fields: ['id', 'email'], limit, context: deps.systemContext,
  } satisfies EngineQueryOptions);
  return ((Array.isArray(rows) ? rows : []) as Array<Record<string, unknown>>)
    .filter((row) => row?.id != null && String(row.id) !== '')
    .map((row) => ({ id: String(row.id), email: String(row.email ?? '') }));
}

/**
 * The `sys_user` ids holding each of `addresses`, keyed by the address as
 * given; an address no user holds has no entry. Spaces around it aside, an
 * address is read as written and in the lower case accounts are stored in, in
 * one read for all of them; one no account spells as written is then read in
 * any letter case. That is at least as wide as {@link accountsOfAddress}, so
 * whoever an address makes an approver is also whom the same address keeps
 * out. A store without `sys_user` holds no user; any other failed read throws.
 */
export async function holdersOfAddresses(
  deps: CurrentMembersDeps,
  addresses: Iterable<string>,
): Promise<ReadonlyMap<string, readonly string[]>> {
  const asked = [...new Set([...addresses].filter(isEmailAddress))];
  const out = new Map<string, readonly string[]>();
  if (!asked.length) return out;
  const texts = [...new Set(asked.map((address) => address.trim()))];
  const spellings = [...new Set(texts.flatMap((text) => [text, text.toLowerCase()]))];
  const accounts: AddressedAccount[] = [];
  try {
    accounts.push(...await accountsWhere(
      deps, spellings.length === 1 ? spellings[0] : { $in: spellings }, MEMBER_SCREEN_READ_LIMIT,
    ));
    const spelled = new Set(accounts.map((account) => account.email));
    for (const text of texts) {
      if (!spelled.has(text)) accounts.push(...await accountsAlike(deps, text));
    }
  } catch (err) {
    if (isObjectAbsentError(err, 'sys_user')) return out;
    throw err;
  }
  const holders = new Map<string, Set<string>>();
  for (const { id, email } of accounts) {
    if (!email) continue;
    const key = email.toLowerCase();
    holders.set(key, (holders.get(key) ?? new Set()).add(id));
  }
  for (const address of asked) {
    const held = holders.get(address.trim().toLowerCase());
    if (held) out.set(address, [...held]);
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
