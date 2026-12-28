// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * No business unit may take the id `__none__` (ADR-0120, the note of 2026-12-27
 * under D1).
 *
 * A `unique: 'company'` key compares `COALESCE(owning_company_id, '__none__')`,
 * so that the records without a company are one group. A company with that id
 * would share the group with them: its records and theirs would refuse each
 * other's values. Its twin on the organization side is `beforeCreateOrganization`
 * in plugin-auth, which reserves `'__global__'`.
 *
 * Every spelling a database may compare as equal is refused, not the exact one
 * alone: MySQL's default collation ignores the case, and a padded comparison
 * the spaces at the end.
 *
 * Create only. An id is the record's address and no update changes it.
 */

import { validationFailure } from '@objectstack/types';

export const BU_RESERVED_ID_GUARD_PACKAGE = 'plugin-sharing:bu-reserved-id-guard';

/** `NO_COMPANY` in `@objectstack/driver-sql` (`schema-drift.ts`), the literal the key folds an empty company to. */
const RESERVED_UNIT_ID = '__none__';

interface HookEngine {
  registerHook(
    event: string,
    handler: (ctx: any) => any | Promise<any>,
    options?: { object?: string | string[]; priority?: number; packageId?: string },
  ): void;
  unregisterHooksByPackage(packageId: string): number;
}

/** Bind the reserved-id refusal on the create of a unit (idempotent: a rebind replaces it). */
export function bindBusinessUnitReservedIdGuard(engine: HookEngine): void {
  if (typeof engine.registerHook !== 'function') return;
  if (typeof engine.unregisterHooksByPackage === 'function') engine.unregisterHooksByPackage(BU_RESERVED_ID_GUARD_PACKAGE);
  engine.registerHook('beforeInsert', (ctx: any) => {
    const id = ctx?.input?.data?.id;
    if (typeof id !== 'string' || id.trim().toLowerCase() !== RESERVED_UNIT_ID) return;
    const message =
      `'${id}' cannot be the id of a business unit: the platform uses '${RESERVED_UNIT_ID}' for the records that ` +
      'have no company. Choose another id, or leave it out and the platform gives one.';
    throw validationFailure(message, [{ field: 'id', code: 'invalid_value', message }]);
  }, { object: 'sys_business_unit', packageId: BU_RESERVED_ID_GUARD_PACKAGE, priority: 100 });
}
