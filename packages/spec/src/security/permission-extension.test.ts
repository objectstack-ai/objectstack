// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#41797, ADR-0168 D3.3] `PermissionExtensionSchema` — the cells a customer
 * changed on an app's permission set — and the stack's pair gate: only an
 * app's paired `.custom` package carries `permissionExtensions`.
 *
 * The rules that need the app's set and the registry (the target is an app's
 * set and not a platform set; the composed result passes the set's own shape)
 * are the item doors' judge (`protocol-permission-extension-item.ts`) and the
 * catalog's composition (`@objectstack/core`).
 */

import { describe, it, expect } from 'vitest';
import { PermissionExtensionSchema, PERMISSION_EXTENSION_OBJECT_CELLS } from './permission-extension.zod';
import { ObjectPermissionSchema } from './permission.zod';
import { ObjectStackDefinitionSchema, defineStack } from '../stack.zod';

const issuesOf = (value: unknown) => {
  const result = PermissionExtensionSchema.safeParse(value);
  return result.success ? [] : result.error.issues.map((i) => ({ code: i.code, path: i.path.join('.'), message: i.message }));
};

const S15 = { extend: 'crm_sales_user', package: 'com.example.crm', basedOn: '4.0.0', objects: { crm_account: { allowExport: false } } };

describe('PermissionExtensionSchema — the body', () => {
  it('parses every cell kind the design names (S15, S16, S18, S19, S28)', () => {
    const body = {
      extend: 'showcase_ops',
      package: 'com.example.showcase',
      basedOn: '0.1.0',
      objects: { showcase_inquiry: { writeScope: 'org', allowExport: false }, showcase_project: { allowRead: true } },
      fields: { 'showcase_project.budget': { readable: false }, 'showcase_project.spent': { editable: true } },
      systemPermissions: { add: ['showcase.export_data'], remove: ['setup.access'] },
      tabPermissions: { showcase_app: 'hidden' },
    };
    expect(PermissionExtensionSchema.parse(body)).toEqual(body);
    expect(issuesOf(S15)).toEqual([]);
  });

  it('names every object cell the set names, and no other (the cells are the set\'s own spelling)', () => {
    const setCells = Object.keys((ObjectPermissionSchema as unknown as { shape: Record<string, unknown> }).shape);
    for (const cell of PERMISSION_EXTENSION_OBJECT_CELLS) expect(setCells).toContain(cell);
  });

  it('refuses an unknown cell name (an unreadable row, ADR-0168 D4.7)', () => {
    expect(issuesOf({ ...S15, objects: { crm_account: { allowExprot: false } } }).map((i) => i.code)).toContain('unrecognized_keys');
    expect(issuesOf({ ...S15, fields: { 'crm_account.name': { hidden: true } } }).map((i) => i.code)).toContain('unrecognized_keys');
  });

  it.each([
    ['label', { label: 'Sales' }],
    ['isDefault', { isDefault: true }],
    ['adminScope', { adminScope: { businessUnit: 'x' } }],
    ['rowLevelSecurity', { rowLevelSecurity: [] }],
    ['name', { name: 'crm_sales_user' }],
  ])('refuses `%s`: not adjustable through an extension (ADR-0168 D3.3)', (_key, extra) => {
    expect(issuesOf({ ...S15, ...extra }).map((i) => i.code)).toContain('unrecognized_keys');
  });

  it('refuses a field key without its object, and a body naming no package', () => {
    expect(issuesOf({ ...S15, fields: { budget: { readable: false } } }).map((i) => i.path)).toEqual(['fields.budget']);
    const { package: _p, ...noPackage } = S15;
    expect(issuesOf(noPackage).map((i) => i.path)).toEqual(['package']);
  });

  it('refuses a record scope that is not one of the set\'s', () => {
    expect(issuesOf({ ...S15, objects: { crm_account: { readScope: 'everyone' } } }).map((i) => i.path)).toEqual(['objects.crm_account.readScope']);
  });
});

const PAIR_ID = 'com.example.crm.custom';
const manifest = (id: string) => ({ id, name: id, namespace: 'crm', version: '1.0.0', type: 'app' as const });
const stackIssuesOf = (stack: unknown) => {
  const result = ObjectStackDefinitionSchema.safeParse(stack);
  return result.success ? [] : result.error.issues.map((i) => ({ code: i.code, path: i.path.join('.'), message: i.message }));
};

describe('ObjectStackDefinitionSchema — only the pair carries `permissionExtensions` (ADR-0168 D3)', () => {
  it('parses a `.custom` pair carrying one (control)', () => {
    expect(stackIssuesOf({ manifest: manifest(PAIR_ID), permissionExtensions: [S15] })).toEqual([]);
  });

  it('refuses an app package carrying one, at `permissionExtensions`', () => {
    const issues = stackIssuesOf({ manifest: manifest('com.example.crm'), permissionExtensions: [S15] });
    expect(issues.map((i) => i.path)).toContain('permissionExtensions');
  });

  it('refuses a non-pair entry of `packages` carrying one, at its manifest', () => {
    const issues = stackIssuesOf({
      manifest: manifest('com.example.host'),
      packages: [{ manifest: { ...manifest('com.example.crm'), permissionExtensions: [S15] } }],
    });
    expect(issues.map((i) => i.path)).toContain('packages.0.manifest.permissionExtensions');
  });

  it('refuses an entry whose `package` is not the pair\'s base', () => {
    const issues = stackIssuesOf({ manifest: manifest(PAIR_ID), permissionExtensions: [{ ...S15, package: 'com.example.other' }] });
    expect(issues).toEqual([expect.objectContaining({ code: 'custom', path: 'permissionExtensions.0.package' })]);
  });

  it.each([
    ['no cells', { extend: 'crm_sales_user', package: 'com.example.crm' }],
    ['empty cells', { extend: 'crm_sales_user', package: 'com.example.crm', objects: {}, systemPermissions: { add: [], remove: [] } }],
  ])('refuses an adjustment of nothing (%s): deleting the row is the restore', (_label, body) => {
    expect(stackIssuesOf({ manifest: manifest(PAIR_ID), permissionExtensions: [body] }))
      .toEqual([expect.objectContaining({ code: 'custom', path: 'permissionExtensions.0' })]);
  });

  it('defineStack refuses two entries for one set in one package, naming the set', () => {
    expect(() => defineStack({ manifest: manifest(PAIR_ID), permissionExtensions: [S15, S15] } as never))
      .toThrow(/Permission extension of 'crm_sales_user'/);
  });
});
