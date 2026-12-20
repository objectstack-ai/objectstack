// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * import-users: a row whose user already exists, refused alike on the dry run
 * and on the import.
 *
 * An `insert` import creates every valid row through better-auth, which
 * refuses an email it already holds. That refusal carries its code in the
 * vendor's `body`, so the import runner, which reads a thrown `code`, read none
 * and answered the generic `IMPORT_ROW_FAILED` with the vendor's English
 * sentence. A dry run writes nothing, so it never met the refusal and counted
 * the row valid.
 *
 * Both halves now answer `USER_ALREADY_EXISTS` (registered as the better-auth
 * pass-through in the error-code ledger) on the match field:
 *  - the import rethrows better-auth's duplicate refusal with that code
 *    ({@link asDuplicateUserRefusal});
 *  - a dry `insert` looks the valid rows' match keys up in `sys_user` in one
 *    read per chunk, and fails each row whose key is taken
 *    ({@link refuseExistingUsersOnDryRun}).
 * `upsert` is untouched: a matched row updates the user it matches.
 */

import type { ImportRowResult } from '@objectstack/rest';

export const USER_ALREADY_EXISTS = 'USER_ALREADY_EXISTS';

/** better-auth's duplicate-user codes (`@better-auth/core` `BASE_ERROR_CODES`, admin plugin `ADMIN_ERROR_CODES`). */
const VENDOR_DUPLICATE_CODES: ReadonlySet<string> = new Set([
  'USER_ALREADY_EXISTS',
  'USER_ALREADY_EXISTS_USE_ANOTHER_EMAIL',
]);

/** The match field of an identity import, as `runAdminImportUsers` names it. */
export type IdentityMatchField = 'email' | 'phone_number';

/** The row error of an inserted row whose phone number another user already holds. */
export const PHONE_HELD_MESSAGE = 'A user with this phone number already exists';

const ROW_MESSAGE: Readonly<Record<IdentityMatchField, string>> = {
  email: 'A user with this email already exists',
  phone_number: PHONE_HELD_MESSAGE,
};

/** Values per `$in` read: one import holds at most 500 rows. */
const LOOKUP_CHUNK = 200;

/**
 * better-auth's duplicate-user refusal as the row error the import runner
 * reads: `code` `USER_ALREADY_EXISTS` on `email`. Any other error is returned
 * as it is.
 */
export function asDuplicateUserRefusal(error: unknown): unknown {
  const vendorCode = (error as { body?: { code?: unknown } } | null)?.body?.code;
  if (typeof vendorCode !== 'string' || !VENDOR_DUPLICATE_CODES.has(vendorCode)) return error;
  return Object.assign(new Error(ROW_MESSAGE.email), { code: USER_ALREADY_EXISTS, field: 'email' });
}

interface ExistingUserReader {
  find(objectName: string, query?: any): Promise<any[]>;
}

/**
 * On a dry `insert`, fail every valid row whose match key a `sys_user` already
 * holds, and drop it from the rows handed to the import runner.
 *
 * `validRows[j]` is the row at original index `validIndex[j]`; `results` is
 * indexed by original row. The two lists are narrowed in place, in step.
 */
export async function refuseExistingUsersOnDryRun(args: {
  engine: ExistingUserReader;
  context: Record<string, unknown>;
  field: IdentityMatchField;
  validRows: Array<Record<string, any>>;
  validIndex: number[];
  results: ImportRowResult[];
}): Promise<void> {
  const { engine, context, field, validRows, validIndex, results } = args;
  const keys = [...new Set(
    validRows.map((row) => row[field]).filter((v): v is string => typeof v === 'string' && v.length > 0),
  )];
  if (keys.length === 0) return;

  const taken = new Set<string>();
  for (let i = 0; i < keys.length; i += LOOKUP_CHUNK) {
    const chunk = keys.slice(i, i + LOOKUP_CHUNK);
    const found = await engine.find('sys_user', {
      where: { [field]: { $in: chunk } }, fields: [field], limit: chunk.length, context,
    });
    for (const user of Array.isArray(found) ? found : []) {
      const value = user?.[field];
      if (typeof value === 'string') taken.add(value);
    }
  }
  if (taken.size === 0) return;

  const keptRows: Array<Record<string, any>> = [];
  const keptIndex: number[] = [];
  for (let j = 0; j < validRows.length; j++) {
    const original = validIndex[j];
    const value = validRows[j][field];
    if (typeof value === 'string' && taken.has(value)) {
      results[original] = {
        row: original + 1, ok: false, action: 'failed', code: USER_ALREADY_EXISTS, field, error: ROW_MESSAGE[field],
      };
      continue;
    }
    keptRows.push(validRows[j]);
    keptIndex.push(original);
  }
  validRows.splice(0, validRows.length, ...keptRows);
  validIndex.splice(0, validIndex.length, ...keptIndex);
}
