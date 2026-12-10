// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [objectstack#40648] `advanced.database.joins` is on (`auth-manager-auth-instance.ts`),
 * so better-auth hands every join to the adapter and reads the joined row back
 * off the key named after the joined model (`@better-auth/core`
 * `db/adapter/factory.mjs`: `if (modelName in data) return data[modelName]`),
 * running its own fallback query only when that key is absent.
 *
 * Two halves are pinned, because together they are why turning the flag on
 * changes exactly one read:
 *
 *  1. **Which joins the adapter fills**: exactly one, the session by its token
 *     with its user (`findSession`). Every other shape is answered without the
 *     joined key, so the factory's fallback runs as it did with the flag off.
 *  2. **No row ever carries a model's name as a key by accident**: no field of
 *     an object the adapter serves, in its stored or its camelCase spelling
 *     (the bridged plugin models are read back camelCased), is named after a
 *     model. Such a field would be taken for a filled join.
 */

import { describe, expect, it } from 'vitest';
import { SystemObjectName } from '@objectstack/spec/system';
import type { CleanedWhere } from 'better-auth/adapters';
import { AUTH_MODEL_TO_PROTOCOL } from './objectql-adapter.js';
import { sessionUserJoinOf } from './session-user-join.js';
import { authIdentityObjects } from './manifest.js';
import { createSessionUserPrefetch, SESSION_USER_PREFETCH_MAX_ENTRIES } from './session-user-prefetch.js';

const byToken: CleanedWhere[] = [{ field: 'token', value: 'tok_40648', operator: 'eq', connector: 'AND' } as CleanedWhere];
const userJoin = { [SystemObjectName.USER]: { modelKey: 'user', on: { from: 'user_id', to: 'id' }, limit: 1, relation: 'one-to-one' } };

/** The joins the adapter fills, as `[base object, joined model]`. Add to it only with a test of the new shape. */
const FILLED_JOINS: ReadonlyArray<readonly [string, string]> = [[SystemObjectName.SESSION, SystemObjectName.USER]];

const objectNames = authIdentityObjects.map((o: { name: string }) => o.name);
const modelNames = new Set<string>([
  ...objectNames,
  ...Object.keys(AUTH_MODEL_TO_PROTOCOL),
  ...Object.values(AUTH_MODEL_TO_PROTOCOL),
  ...Object.values(SystemObjectName),
]);

describe('[objectstack#40648] the joins the adapter fills', () => {
  it('fills the session-by-token read with its user, and names the user column', () => {
    expect(sessionUserJoinOf(SystemObjectName.SESSION, byToken, undefined, userJoin)).toEqual({
      userModel: SystemObjectName.USER,
      from: 'user_id',
    });
  });

  it('fills no other base object and joined model pair', () => {
    const filled: Array<[string, string]> = [];
    for (const base of objectNames) {
      for (const joined of modelNames) {
        const join = { [joined]: { modelKey: joined, on: { from: 'user_id', to: 'id' }, limit: 1, relation: 'one-to-one' } };
        if (sessionUserJoinOf(base, byToken, undefined, join)) filled.push([base, joined]);
      }
    }
    // better-auth's own model name for the user resolves to the same object.
    expect(filled.filter(([, joined]) => joined === 'user')).toEqual([[SystemObjectName.SESSION, 'user']]);
    expect(filled.filter(([, joined]) => joined !== 'user')).toEqual(FILLED_JOINS);
  });

  it.each([
    ['a projection', byToken, ['id', 'user_id'], userJoin],
    ['a second where clause', [...byToken, { field: 'user_id', value: 'u', operator: 'eq', connector: 'AND' } as CleanedWhere], undefined, userJoin],
    ['a lookup by another column', [{ field: 'id', value: 's', operator: 'eq', connector: 'AND' } as CleanedWhere], undefined, userJoin],
    ['a token range', [{ ...byToken[0]!, operator: 'in', value: ['a', 'b'] } as unknown as CleanedWhere], undefined, userJoin],
    ['an empty token', [{ ...byToken[0]!, value: '' } as CleanedWhere], undefined, userJoin],
    ['no join', byToken, undefined, undefined],
    ['two joins', byToken, undefined, { ...userJoin, [SystemObjectName.ACCOUNT]: { on: { from: 'id', to: 'user_id' }, relation: 'one-to-many' } }],
    ['a one-to-many user join', byToken, undefined, { [SystemObjectName.USER]: { on: { from: 'user_id', to: 'id' }, relation: 'one-to-many' } }],
    ['a user join on another column', byToken, undefined, { [SystemObjectName.USER]: { on: { from: 'user_id', to: 'email' }, relation: 'one-to-one' } }],
  ])('leaves %s to the factory\'s fallback', (_name, where, select, join) => {
    expect(sessionUserJoinOf(SystemObjectName.SESSION, where as CleanedWhere[], select as string[] | undefined, join)).toBeNull();
  });
});

describe('[objectstack#40648] no row carries a model name as a key', () => {
  const camel = (s: string) => s.replace(/_([a-z])/g, (_m, c: string) => c.toUpperCase());

  it.each(authIdentityObjects.map((o: { name: string; fields: Record<string, unknown> }) => [o.name, o]))(
    '%s has no field named after a model',
    (_name, object) => {
      const keys = Object.keys((object as { fields: Record<string, unknown> }).fields ?? {});
      const clashes = keys.flatMap((k) => [k, camel(k)]).filter((k) => modelNames.has(k));
      expect(clashes).toEqual([]);
    },
  );
});

describe('[objectstack#40648] the session-user hint store', () => {
  it('keeps no raw token, and forgets on request', () => {
    const store = createSessionUserPrefetch();
    store.remember('raw-token-value', 'usr_1');
    expect(store.hintFor('raw-token-value')).toBe('usr_1');
    expect(store.hintFor('another-token')).toBeUndefined();
    store.forget('raw-token-value');
    expect(store.hintFor('raw-token-value')).toBeUndefined();
    expect(store.size).toBe(0);
  });

  it('is bounded, least recently used first out', () => {
    const store = createSessionUserPrefetch(3);
    store.remember('a', 'u_a');
    store.remember('b', 'u_b');
    store.remember('c', 'u_c');
    expect(store.hintFor('a')).toBe('u_a'); // `a` is now the most recent
    store.remember('d', 'u_d');
    expect(store.size).toBe(3);
    expect(store.hintFor('b')).toBeUndefined();
    expect(store.hintFor('a')).toBe('u_a');
    expect(SESSION_USER_PREFETCH_MAX_ENTRIES).toBe(1_000);
  });

  it('holds hashes only: no key or value of its map is the token', () => {
    const store = createSessionUserPrefetch();
    const seen: unknown[] = [];
    const set = Map.prototype.set;
    Map.prototype.set = function (this: Map<unknown, unknown>, k: unknown, v: unknown) {
      seen.push(k, v);
      return set.call(this, k, v);
    };
    try {
      store.remember('raw-token-value', 'usr_1');
    } finally {
      Map.prototype.set = set;
    }
    expect(seen).not.toContain('raw-token-value');
    expect(seen.some((v) => typeof v === 'string' && /^[0-9a-f]{64}$/.test(v))).toBe(true);
  });
});
