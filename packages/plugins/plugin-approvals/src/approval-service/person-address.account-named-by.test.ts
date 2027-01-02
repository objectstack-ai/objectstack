// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import { describe, expect, it } from 'vitest';
import type { CurrentMembersDeps } from './current-members.js';
import { accountNamedBy } from './person-address.js';

/** A store that compares text without regard to case, as some do. */
function caseBlindStore(rows: Array<{ id: string; email: string }>): CurrentMembersDeps {
  const find = async (_object: string, { where, limit }: { where: { id?: unknown; email?: unknown }; limit: number }) => {
    const [[column, asked]] = Object.entries(where) as [['id' | 'email', unknown]];
    return rows.filter((row) => row[column].toLowerCase() === String(asked).toLowerCase()).slice(0, limit);
  };
  return { engine: { find }, systemContext: {} } as unknown as CurrentMembersDeps;
}

describe('accountNamedBy', () => {
  const store = caseBlindStore([{ id: 'USR_A', email: 'other@example.test' }, { id: 'usr_a', email: 'ann@example.test' }]);

  it('reads an id by its exact text, also where the store takes another id for equal', async () => {
    expect(await accountNamedBy(store, 'usr_a')).toEqual({ id: 'usr_a', email: 'ann@example.test' });
    expect(await accountNamedBy(store, 'Usr_a')).toBeUndefined();
  });

  it('reads an email, and no account from a `kind:value` address', async () => {
    expect(await accountNamedBy(store, 'ann@example.test')).toEqual({ id: 'usr_a', email: 'ann@example.test' });
    expect(await accountNamedBy(store, 'position:usr_a')).toBeUndefined();
  });
});
