// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * account-by-address — the ONE answer to "which account does this e-mail
 * address name" for a recipient: the flow `notify` step that checks an address
 * before it sends, the messaging service that delivers to it, and the approval
 * notice that asks what its reader may see all ask it, so the person a check
 * finds is the person the message reaches.
 *
 * The rule, spaces around the address aside:
 *
 *  - the account whose address is spelled exactly as written is the one meant;
 *  - otherwise the account whose address is the written one in lower case, the
 *    form sign-up stores every address in.
 *
 * Both spellings of every address are asked for in one read that the unique
 * index on `sys_user.email` answers. That is the whole look-up, on purpose: most
 * addresses a notification names belong to no user, and reading every account
 * in any letter case for each of them costs a scan of the table. So an account
 * stored in mixed case (written past sign-up) is sure to answer its exact
 * spelling only. Another spelling finds it where the read returned it anyway,
 * because the store ignores case or the same list holds its exact spelling.
 *
 * ⛔ Not the rule for who may decide an approval. `accountsOfAddress` in
 * `@objectstack/plugin-approvals` reads every letter case, and names nobody
 * when several accounts differ in nothing else.
 */

import { foldAsciiCase } from '@objectstack/spec/data';

/**
 * Reads the accounts whose `email` equals one of the given spellings, each
 * with its `id` and `email`, `limit` rows at most. The caller's own read: its
 * engine, its execution context and its object name stay with it, and what it
 * throws passes through.
 */
export type AccountsByEmailRead = (
  email: string | { $in: string[] },
  limit: number,
) => Promise<ReadonlyArray<Record<string, unknown>> | null | undefined>;

/** How many addresses one read asks about. */
const ADDRESSES_PER_READ = 100;

/**
 * The id of the account each of `addresses` names, keyed by the address as
 * given; an address that names no account has no entry.
 */
export async function accountIdsByAddress(
  addresses: Iterable<string>,
  read: AccountsByEmailRead,
): Promise<ReadonlyMap<string, string>> {
  const out = new Map<string, string>();
  const asked = [...new Set(addresses)];
  for (let start = 0; start < asked.length; start += ADDRESSES_PER_READ) {
    const some = asked.slice(start, start + ADDRESSES_PER_READ);
    const spellings = [...new Set(some.flatMap((address) => [address.trim(), foldAsciiCase(address.trim())]))];
    // Room for a store that compares without regard to case and answers other spellings too.
    const rows = await read(spellings.length === 1 ? spellings[0] : { $in: spellings }, spellings.length * 2);
    // The text decides, not the store's comparison.
    const bySpelling = new Map<string, string>();
    const alike = new Map<string, Set<string>>();
    for (const row of Array.isArray(rows) ? rows : []) {
      if (row?.id == null || String(row.id) === '' || typeof row.email !== 'string') continue;
      const id = String(row.id);
      const folded = foldAsciiCase(row.email);
      bySpelling.set(row.email, id);
      alike.set(folded, (alike.get(folded) ?? new Set()).add(id));
    }
    for (const address of some) {
      const written = address.trim();
      const folded = foldAsciiCase(written);
      const others = alike.get(folded);
      const id = bySpelling.get(written) ?? bySpelling.get(folded) ?? (others?.size === 1 ? [...others][0] : undefined);
      if (id !== undefined) out.set(address, id);
    }
  }
  return out;
}
