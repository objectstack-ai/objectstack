// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#44854] Which registrations may ask for the transaction of their write. The
 * transaction itself is measured on real databases in `@objectstack/runtime`'s
 * `hook-write-unit-real-driver-44854.integration.test.ts`.
 */

import { describe, expect, it } from 'vitest';
import { ObjectQL } from './engine.js';

const register = (event: string, requireTransaction: boolean | undefined) =>
  () => new ObjectQL({ logger: { debug() {}, info() {}, warn() {}, error() {} } } as never)
    .registerHook(event, () => {}, { object: 'case', requireTransaction });

describe('[#44854] requireTransaction at registration', () => {
  it.each(['beforeInsert', 'afterInsert', 'beforeUpdate', 'afterUpdate', 'beforeDelete', 'afterDelete'])(
    'a write event takes it: %s',
    (event) => { expect(register(event, true)).not.toThrow(); },
  );

  it.each(['beforeFind', 'afterFind', 'some:pluginEvent'])('refused on %s, which opens no transaction', (event) => {
    expect(register(event, true)).toThrow(/requireTransaction.*only a write can give/s);
    expect(register(event, false)).not.toThrow();
    expect(register(event, undefined)).not.toThrow();
  });

  it('an object no driver serves cannot run in one', () => {
    expect(new ObjectQL().canRequireTransaction('case')).toBe(false);
  });
});
