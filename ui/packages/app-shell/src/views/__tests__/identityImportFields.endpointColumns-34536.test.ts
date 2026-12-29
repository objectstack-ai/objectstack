/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * The user import's mapping targets are the import-users endpoint's columns
 * (objectstack#34536).
 *
 * `identityImportFields` is the only list of columns the wizard can map, and a
 * column it does not offer never reaches the request: the wizard sends mapped
 * columns only. `POST /api/v1/auth/admin/import-users`
 * (`@objectstack/plugin-auth`, `admin-import-users.ts`) reads two kinds of
 * column by name:
 *
 *   - the second-pass columns, each declared as one `const <X>_COLUMN = '<name>'`
 *     (`manager_id`, `positions`, `business_unit`), read off the row and
 *     resolved after every row lands;
 *   - the `sys_user` columns its create path reads (`data.<name>` inside
 *     `createData`).
 *
 * The console does not depend on that server plugin, so this file reads its
 * source and compares both directions: a column the endpoint gains and the
 * wizard does not offer, and a column the wizard offers and the endpoint does
 * not read, are both red. Each extraction asserts it found its anchor first, so
 * a refactor that moves the reads fails here rather than comparing nothing.
 *
 * Deliberately outside the set: the profile fields an upsert may update on an
 * existing user but the create path does not read (`image`, `locale` in
 * `SYS_USER_IMPORT_UPDATE_FIELDS`), and the phone column's legacy aliases
 * (`phoneNumber`, `phone`), which the endpoint folds into `phone_number`.
 *
 * The endpoint also saves the fields an installed package adds to `sys_user`
 * (objectstack#42798). Those are known at runtime only, so the wizard derives
 * them from the served object: every writable field this person may edit, minus
 * the platform's own writable profile fields. That the platform has no other
 * writable field is held on the server's side, on the served object:
 * `packages/qa/dogfood/test/import-users-added-fields.dogfood.test.ts`.
 */
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { identityImportFields, PROFILE_FIELDS_NOT_OFFERED } from '../IdentityImportPanels';

const here = path.dirname(fileURLToPath(import.meta.url));
const ENDPOINT_SOURCE = path.resolve(here, '../../../../../../packages/plugins/plugin-auth/src/admin-import-users.ts');


const source = readFileSync(ENDPOINT_SOURCE, 'utf8');

/** `const MANAGER_COLUMN = 'manager_id';` → `manager_id`, one per declaration. */
function declaredColumns(src: string): string[] {
  return [...src.matchAll(/^const [A-Z_]+_COLUMN = '([a-z_]+)';$/gm)].map((m) => m[1]);
}

/** The `data.<name>` reads between `async createData(` and `async updateData(`. */
function createPathColumns(src: string): string[] {
  const start = src.indexOf('async createData(');
  const end = src.indexOf('async updateData(');
  expect(start, 'admin-import-users.ts no longer declares `async createData(`').toBeGreaterThan(-1);
  expect(end, '`async updateData(` must follow `async createData(`').toBeGreaterThan(start);
  return [...new Set([...src.slice(start, end).matchAll(/\bdata\.([a-z_]+)\b/g)].map((m) => m[1]))];
}

describe('identityImportFields: the wizard offers exactly the columns import-users reads (objectstack#34536)', () => {
  const offered = identityImportFields(undefined).map((f) => f.name);

  it('reads the endpoint\'s second-pass columns, manager_id among them', () => {
    expect(declaredColumns(source)).toEqual(expect.arrayContaining(['manager_id', 'positions', 'business_unit']));
  });

  it('reads the endpoint\'s create-path columns, email among them', () => {
    expect(createPathColumns(source)).toEqual(expect.arrayContaining(['email', 'name']));
  });

  it('offers every column the endpoint reads, and nothing else', () => {
    const accepted = [...new Set([...declaredColumns(source), ...createPathColumns(source)])];
    expect([...offered].sort()).toEqual([...accepted].sort());
  });

  it('offers each column once', () => {
    expect(new Set(offered).size).toBe(offered.length);
  });
});

describe('identityImportFields: the fields a package adds are offered too (objectstack#42798)', () => {
  const served: Record<string, any> = {
    name: { type: 'text', label: 'Name', readonly: false },
    image: { type: 'url', label: 'Profile Image' },
    locale: { type: 'text', label: 'Locale' },
    email: { type: 'email', label: 'Email', readonly: true },
    banned: { type: 'boolean', label: 'Banned', readonly: true },
    created_at: { type: 'datetime', label: 'Created At', readonly: true },
  };
  const own = identityImportFields(undefined).map((f) => f.name);
  const extra = (fields: Record<string, unknown>, perms?: Parameters<typeof identityImportFields>[1]) =>
    identityImportFields({ ...served, ...fields }, perms).filter((f) => !own.includes(f.name));

  it('with no package installed the served object adds nothing', () => {
    expect(PROFILE_FIELDS_NOT_OFFERED).toEqual(['image', 'locale']);
    expect(extra({})).toEqual([]);
  });

  it('a package\'s writable field is offered with its label and type; a read-only or computed one is not', () => {
    expect(extra({
      acme_badge: { type: 'text', label: 'Badge' },
      acme_level: { type: 'select', label: 'Level', options: [{ value: 'a', label: 'A' }], required: true },
      acme_ro: { type: 'text', label: 'Read only', readonly: true },
      acme_sum: { type: 'formula', label: 'Sum', expression: '1 + 1' },
      acme_no: { type: 'autonumber', label: 'No.' },
    })).toEqual([
      { name: 'acme_badge', label: 'Badge', type: 'text' },
      { name: 'acme_level', label: 'Level', type: 'select', options: [{ value: 'a', label: 'A' }] },
    ]);
  });

  it('a field this person may not edit is not offered; the endpoint\'s own columns stay', () => {
    const asked: string[] = [];
    const perms = {
      isLoaded: true,
      checkField: (object: string, field: string, op: string) => {
        asked.push(`${object}.${field}:${op}`);
        return field === 'acme_badge';
      },
    };
    const fields = { acme_badge: { type: 'text', label: 'Badge' }, acme_lock: { type: 'text', label: 'Lock' } };
    expect(extra(fields, perms).map((f) => f.name)).toEqual(['acme_badge']);
    expect(asked).toContain('sys_user.acme_lock:write');
    expect(identityImportFields({ ...served, ...fields }, perms).map((f) => f.name)).toEqual([...own, 'acme_badge']);
  });

  it('a served field named business_unit keeps the column: it is offered with its own label and type, the unit is not', () => {
    const at = (fields: Record<string, unknown>, label?: string) =>
      identityImportFields({ ...served, ...fields }, undefined, label).filter((f) => f.name === 'business_unit');
    expect(at({ business_unit: { type: 'select', label: 'Cost centre', options: [{ value: 'a', label: 'A' }] } }, '业务单元'))
      .toEqual([{ name: 'business_unit', label: 'Cost centre', type: 'select', options: [{ value: 'a', label: 'A' }] }]);
    expect(at({ business_unit: { type: 'text', label: 'Locked', readonly: true } })).toEqual([]);
    expect(at({}, '业务单元')).toEqual([{ name: 'business_unit', label: '业务单元', type: 'text', wholeHeaderOnly: true }]);
  });

  it('a package field named like one of the endpoint\'s own columns is not offered twice', () => {
    const names = identityImportFields({ ...served, positions: { type: 'text', label: 'Theirs' } }).map((f) => f.name);
    expect(names.filter((n) => n === 'positions')).toHaveLength(1);
  });
});
