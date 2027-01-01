// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import { describe, it, expect } from 'vitest';
import { accountIdsByAddress, type AccountsByEmailRead } from './account-by-address.js';

const accountIdByAddress = async (address: string, read: AccountsByEmailRead) =>
  (await accountIdsByAddress([address], read)).get(address);

const ACCOUNTS = [
  { id: 'u_mail', email: 'mail@example.com' },
  { id: 'u_mixed', email: 'Max.Mixed@Example.com' },
  { id: 'u_twin_lower', email: 'twin@example.com' },
  { id: 'u_twin_upper', email: 'Twin@example.com' },
  { id: 'u_jose', email: 'josé@example.com' },
];

/** A store holding `accounts`, comparing text by `same`; records every read. */
function store(accounts: ReadonlyArray<Record<string, unknown>>, same = (a: string, b: string) => a === b) {
  const reads: Array<string | { $in: string[] }> = [];
  const read: AccountsByEmailRead = async (email) => {
    reads.push(email);
    const spellings = typeof email === 'string' ? [email] : email.$in;
    return accounts.filter((account) => spellings.some((spelling) => same(String(account.email), spelling)));
  };
  return { read, reads };
}

const anyCase = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();

/** What each written address names: on a store that compares text exactly, and on one that ignores case. */
const CASES: ReadonlyArray<[what: string, written: string, exact: string | undefined, anyCase: string | undefined]> = [
  ['the account\'s own spelling', 'mail@example.com', 'u_mail', 'u_mail'],
  ['another letter case', 'Mail@Example.COM', 'u_mail', 'u_mail'],
  ['spaces around it', ' Mail@example.com ', 'u_mail', 'u_mail'],
  ['the exact spelling of an account stored in mixed case', 'Max.Mixed@Example.com', 'u_mixed', 'u_mixed'],
  ['another spelling of an account stored in mixed case', 'max.mixed@example.com', undefined, 'u_mixed'],
  ['the exact spelling of one of two accounts that differ only in case', 'Twin@example.com', 'u_twin_upper', 'u_twin_upper'],
  ['a third spelling of two accounts that differ only in case', 'TWIN@example.com', 'u_twin_lower', 'u_twin_lower'],
  ['a letter outside ASCII in another case', 'JOSÉ@example.com', undefined, undefined],
  ['an address that only contains an account\'s', 'x.mail@example.com', undefined, undefined],
  ['an address no account carries', 'Nobody@example.com', undefined, undefined],
];

describe('accountIdsByAddress — the account an e-mail address names for a recipient', () => {
  it.each(CASES)('%s: %s', async (_what, written, exact, folded) => {
    expect(await accountIdByAddress(written, store(ACCOUNTS).read)).toBe(exact);
    expect(await accountIdByAddress(written, store(ACCOUNTS, anyCase).read)).toBe(folded);
  });

  it('names nobody when a store answers several accounts and none is spelled as written or in lower case', async () => {
    const twins = [{ id: 'a', email: 'Twin@example.com' }, { id: 'b', email: 'tWin@example.com' }];
    expect(await accountIdByAddress('TWIN@example.com', store(twins, anyCase).read)).toBeUndefined();
  });

  it('asks one read: the written spelling, and the lower-case one with it only where they differ', async () => {
    const { read, reads } = store(ACCOUNTS);
    await accountIdByAddress('nobody@example.com', read);
    await accountIdByAddress('Nobody@example.com', read);
    expect(reads).toEqual(['nobody@example.com', { $in: ['Nobody@example.com', 'nobody@example.com'] }]);
  });

  it('answers a list in one read for each hundred addresses, keyed as given', async () => {
    const { read, reads } = store(ACCOUNTS);
    const list = Array.from({ length: 150 }, (_, i) => `Outside${i}@example.com`);
    const named = await accountIdsByAddress([...list, 'Mail@Example.com', ' mail@example.com', 'Twin@example.com', 'TWIN@example.com'], read);
    expect(reads).toHaveLength(2);
    expect([...named]).toEqual([
      ['Mail@Example.com', 'u_mail'], [' mail@example.com', 'u_mail'], ['Twin@example.com', 'u_twin_upper'], ['TWIN@example.com', 'u_twin_lower'],
    ]);
    expect((await accountIdsByAddress([], read)).size).toBe(0);
    expect(reads).toHaveLength(2);
  });

  it('finds an account stored in mixed case by another spelling where its exact one is in the same list', async () => {
    const both = await accountIdsByAddress(['max.mixed@example.com', 'Max.Mixed@Example.com'], store(ACCOUNTS).read);
    expect([...both.values()]).toEqual(['u_mixed', 'u_mixed']);
  });

  it('answers a row without an id, or a read without rows, as no account, and passes a failed read on', async () => {
    expect(await accountIdByAddress('a@b.example', async () => [{ id: '', email: 'a@b.example' }])).toBeUndefined();
    expect(await accountIdByAddress('a@b.example', async () => undefined)).toBeUndefined();
    await expect(accountIdByAddress('a@b.example', async () => { throw new Error('locked'); })).rejects.toThrow('locked');
  });
});
