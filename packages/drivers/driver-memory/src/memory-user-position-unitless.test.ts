// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#44073] `sys_user_position`'s key took its business unit in: `(user_id,
 * position, business_unit_id, organization_id)`, `unique: 'global'`. On this
 * driver that carries a DECLARED LIMIT, measured here, as the grant key's does
 * (`memory-user-permission-set-packageless.test.ts`).
 *
 * On SQL and Mongo a runtime guard keeps the assignments without a unit to one per
 * person, position and organization (`metadata-protocol`'s
 * `user-position-unitless-index.ts`, `driver-mongodb`'s `RUNTIME_OWNED_UNIQUES`).
 * This driver has no seam for either, and a NULL key part exempts a row from the
 * declared key, so a second such assignment is ADMITTED. The admission is asserted
 * so that a future guard here turns this red and withdraws the limit on purpose.
 */

import { beforeEach, describe, expect, it } from 'vitest';
import { InMemoryDriver } from './memory-driver.js';

const TABLE = 'sys_user_position';
const assignments = (fields: string[]) => ({
  name: TABLE,
  fields: {
    id: { type: 'text' },
    user_id: { type: 'text' },
    position: { type: 'text' },
    business_unit_id: { type: 'text' },
    organization_id: { type: 'text' },
  },
  indexes: [{ fields, unique: 'global' as const }],
});

async function lands(driver: InMemoryDriver, id: string, unit: string | null): Promise<boolean> {
  try {
    await driver.create(TABLE, { id, user_id: 'u1', position: 'manager', business_unit_id: unit, organization_id: 'org_1' });
    return true;
  } catch {
    return false;
  }
}

describe('[#44073] driver-memory and the assignment key that took its unit in', () => {
  let now: InMemoryDriver;
  let old: InMemoryDriver;

  beforeEach(async () => {
    now = new InMemoryDriver();
    await now.syncSchema(TABLE, assignments(['user_id', 'position', 'business_unit_id', 'organization_id']));
    old = new InMemoryDriver();
    await old.syncSchema(TABLE, assignments(['user_id', 'position', 'organization_id']));
  });

  it('one position in two units is admitted, one unit twice is refused (the key working as declared)', async () => {
    expect([await lands(now, 'e1', 'east'), await lands(now, 's1', 'south'), await lands(now, 'e2', 'east')]).toEqual([true, true, false]);
    expect([await lands(old, 'e1', 'east'), await lands(old, 's1', 'south')]).toEqual([true, false]);
  });

  it('THE DECLARED LIMIT: a second assignment without a unit is admitted here, where the old key refused it', async () => {
    expect([await lands(old, 'a', null), await lands(old, 'b', null)]).toEqual([true, false]);
    expect([await lands(now, 'a', null), await lands(now, 'b', null)]).toEqual([true, true]);
  });
});
