// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/** The ways in a hold closes (ADR-0166 D8 rule 10), below the doors that ask. The doors: `__tests__/directory-door.real-store.test.ts`. */

import { describe, expect, it } from 'vitest';
import { hasOtherWayIn, withoutFullyHeld } from './directory-hold.js';

const row = (id: string, user: string, provider: string, held = false) => ({ id, user_id: user, provider_id: provider, held_at: held ? new Date() : null });
const reader = (rows: unknown) => ({ find: async () => rows });

describe('another way in', () => {
  it('without a data engine there is no hold, so an unlink is not refused for one', async () => {
    expect(await hasOtherWayIn(undefined, 'u', 'a')).toBe(true);
  });

  it('is a method that is not held and not of a provider that is', async () => {
    const other = (rows: unknown[]) => hasOtherWayIn(reader([row('a', 'u', 'github'), ...rows]), 'u', 'a');
    expect(await other([])).toBe(false);
    expect(await other([row('b', 'u', 'corp')])).toBe(true);
    expect(await other([row('b', 'u', 'corp', true)])).toBe(false);
    expect(await other([row('b', 'u', 'corp', true), row('c', 'u', 'corp')])).toBe(false);
  });

  it('the held one itself may go: what it closed is open then', async () => {
    expect(await hasOtherWayIn(reader([row('a', 'u', 'corp', true), row('b', 'u', 'corp')]), 'u', 'a')).toBe(true);
  });

  it('throws when the methods cannot be read', async () => {
    await expect(hasOtherWayIn(reader(undefined), 'u', 'a')).rejects.toThrow('could not be read');
  });
});

describe('the administrators a hold leaves', () => {
  it('drops who has every method held, and keeps who has none at all', () => {
    const rows = [row('1', 'held', 'corp', true), row('2', 'held', 'corp'), row('3', 'open', 'corp', true), row('4', 'open', 'credential')];
    expect([...withoutFullyHeld(new Set(['held', 'open', 'none']), rows)]).toEqual(['open', 'none']);
  });
});
