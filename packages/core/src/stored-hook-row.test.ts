// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#44439, #44539] `storedHookRow`: the reader, and the list the engines of a
 * process add their lookups to. What an engine keeps is pinned in
 * `packages/objectql/src/hook-stored-row.test.ts`.
 */

import { describe, it, expect, vi } from 'vitest';
import type { HookContext } from '@objectstack/spec/data';
import { addStoredHookRowLookup, storedHookRow, type StoredHookRow } from './stored-hook-row.js';

const SLOT = Symbol.for('objectstack.objectql.storedHookRowLookups');
const ctx = (members: Record<string, unknown>): HookContext => ({ object: 'o', input: {}, ...members }) as unknown as HookContext;
const another = async (): Promise<typeof import('./stored-hook-row.js')> => {
  vi.resetModules();
  return import('./stored-hook-row.js');
};
/** An engine's half: keeps `stored` for a context whose hook then shaped the answer. */
const engine = (add: typeof addStoredHookRowLookup) => {
  const kept = new WeakMap<object, StoredHookRow>();
  add((context) => kept.get(context));
  return (stored: StoredHookRow): HookContext => {
    const context = ctx({ result: { id: 'ANSWER' }, previous: { id: 'ANSWER' } });
    kept.set(context, stored);
    return context;
  };
};

describe('storedHookRow', () => {
  it('answers what the engine that dispatched the context kept, whatever the hooks left on it', () => {
    const [first, second] = [engine(addStoredHookRowLookup), engine(addStoredHookRowLookup)];
    for (const dispatched of [first, second]) {
      const stored = { result: { id: '1' }, previous: undefined };
      expect(storedHookRow(dispatched(stored))).toEqual(stored);
    }
  });

  it('answers a kept `null` as `null`, not the hook\'s answer', () => {
    expect(storedHookRow(engine(addStoredHookRowLookup)({ result: null, previous: { id: '1' } }))).toEqual({ result: null, previous: { id: '1' } });
  });

  it('answers a context\'s own members where no engine dispatched it, and nothing for no context', () => {
    const result = { id: '1' };
    expect(storedHookRow(ctx({ result }))).toEqual({ result, previous: undefined });
    expect(storedHookRow(ctx({ previous: result }))).toEqual({ result: undefined, previous: result });
    expect(storedHookRow(undefined as unknown as HookContext)).toEqual({ result: undefined, previous: undefined });
  });

  describe('the list the copies of this module share', () => {
    it('is read through another copy, both ways', async () => {
      const other = await another();
      expect(other.storedHookRow).not.toBe(storedHookRow);
      const stored = { result: { id: '1' }, previous: undefined };
      expect(other.storedHookRow(engine(addStoredHookRowLookup)(stored))).toEqual(stored);
      expect(storedHookRow(engine(other.addStoredHookRowLookup)(stored))).toEqual(stored);
    });

    it('can be added to and asked, and nothing replaces or drops a lookup', async () => {
      const list = (globalThis as any)[SLOT];
      expect(Object.getOwnPropertyDescriptor(globalThis, SLOT)).toMatchObject({ writable: false, configurable: false });
      expect(Reflect.set(globalThis, SLOT, [])).toBe(false);
      expect(Reflect.deleteProperty(globalThis, SLOT)).toBe(false);
      expect(Reflect.set(list, 'find', () => undefined)).toBe(false);
      expect(Reflect.ownKeys(list).sort()).toEqual(['add', 'find']);
      expect((await another()).storedHookRow(engine(addStoredHookRowLookup)({ result: 1, previous: 2 }))).toEqual({ result: 1, previous: 2 });
    });

    it('a slot that holds another form stays, and a copy that finds it answers for the engines that added to it', async () => {
      const real = Symbol.for;
      const probe = Symbol('a slot of another form');
      const foreign: unknown[] = [() => undefined];
      (globalThis as any)[probe] = foreign;
      const redirected = vi.spyOn(Symbol, 'for').mockImplementation((key) => (real(key) === SLOT ? probe : real(key)));
      try {
        const other = await another();
        expect((globalThis as any)[probe]).toBe(foreign);
        expect(foreign).toHaveLength(1);
        expect(other.storedHookRow(engine(other.addStoredHookRowLookup)({ result: { id: '1' }, previous: undefined })).result).toEqual({ id: '1' });
        expect(other.storedHookRow(ctx({ result: 'its own' })).result).toBe('its own');
      } finally {
        redirected.mockRestore();
        delete (globalThis as any)[probe];
      }
    });
  });
});
