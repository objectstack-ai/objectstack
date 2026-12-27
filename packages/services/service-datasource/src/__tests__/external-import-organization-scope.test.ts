// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#44402] `importObject` saves the organization scope its caller states.
 *
 * A deployment that walls its organizations apart needs every external object
 * to state whose rows it holds (ADR-0015 §10), and an import had no word for
 * it. `organizationScope` is that word: `'shared'`, or the remote column that
 * holds each row's organization id. Each case reads the saved object back
 * through `externalOrganizationScopeOf`, the reading the boot itself takes.
 */

import { describe, expect, it } from 'vitest';
// The service source loads the driver on demand: pay that load at collection, not inside a clocked case.
import '@objectstack/driver-sql';
import { externalOrganizationScopeOf } from '@objectstack/core';
import type { ImportObjectOpts, IntrospectedSchema } from '@objectstack/spec/contracts';
import { ExternalDatasourceService } from '../external-datasource-service.js';

function federation(columns: string[]) {
  const saved: Record<string, unknown>[] = [];
  let introspected = 0;
  const service = new ExternalDatasourceService({
    introspect: async () => {
      introspected += 1;
      return {
        dialect: 'sqlite',
        introspectedAt: '2026-12-24T00:00:00.000Z',
        tables: {
          customers: {
            name: 'customers',
            columns: columns.map((name) => ({ name, type: 'varchar', nullable: true, primaryKey: name === 'id' })),
          },
        },
      } as unknown as IntrospectedSchema;
    },
    getDatasource: async (name) => ({ name, schemaMode: 'external' }),
    getObject: async () => undefined,
    listObjects: async () => [],
    persistObject: async (_name, definition) => {
      saved.push(definition);
    },
  });
  const importCustomers = (opts?: unknown) => service.importObject('erp', 'customers', opts as ImportObjectOpts);
  return { service, importCustomers, saved, introspected: () => introspected };
}

describe('an import that states an organization scope', () => {
  it("'shared' saves an object that opted out of the wall, its columns untouched", async () => {
    const { importCustomers, saved } = federation(['id', 'org_ref']);
    const { definition, review } = await importCustomers({ organizationScope: 'shared' });
    expect(definition).toMatchObject({ tenancy: { enabled: false }, fields: { id: {}, org_ref: {} } });
    expect(externalOrganizationScopeOf(definition)).toBe('shared');
    expect(saved).toEqual([definition]);
    expect(review).toEqual([]);
  });

  it.each([
    ['organization_id', {}],
    ['OrganizationId', {}],
    ['org_ref', { rename: { org_ref: 'organization_id' } }],
  ])("'shared' over the table's own organization column %s says so in the review", async (column, opts) => {
    const { importCustomers } = federation(['id', column]);
    const { definition, review } = await importCustomers({ ...opts, organizationScope: 'shared' });
    expect(externalOrganizationScopeOf(definition)).toBe('shared');
    expect(review).toEqual([
      { column, remoteType: 'varchar', note: 'this table has an organization column — saved shared by every organization, as stated' },
    ]);
  });

  it('{ column } saves that column as the organization field, bound to its remote name', async () => {
    const { importCustomers } = federation(['id', 'org_ref']);
    const { definition } = await importCustomers({ organizationScope: { column: 'org_ref' } });
    expect(definition.external).toEqual({ remoteName: 'customers', columnMap: { org_ref: 'organization_id' } });
    expect(Object.keys(definition.fields as object)).toEqual(['id', 'organization_id']);
    expect(definition).not.toHaveProperty('tenancy');
    expect(externalOrganizationScopeOf(definition)).toBe('walled');
  });

  it('{ column } naming a column already called organization_id needs no mapping', async () => {
    const { importCustomers } = federation(['id', 'organization_id']);
    const { definition } = await importCustomers({ organizationScope: { column: 'organization_id' } });
    expect(definition.external).toEqual({ remoteName: 'customers' });
    expect(externalOrganizationScopeOf(definition)).toBe('walled');
  });

  it.each([
    ['before', ['id', 'organization_id', 'org_ref']],
    ['after', ['id', 'org_ref', 'organization_id']],
  ])('the named column keeps the organization field when another column of that name comes %s it', async (_where, columns) => {
    const { importCustomers } = federation(columns);
    const { definition, review } = await importCustomers({ organizationScope: { column: 'org_ref' } });
    expect(definition.external).toMatchObject({
      columnMap: { org_ref: 'organization_id', organization_id: 'organization_id_2' },
    });
    expect(review).toEqual([expect.objectContaining({ column: 'organization_id' })]);
  });

  it('control: an import that states none saves what its columns state', async () => {
    const undeclared = await federation(['id', 'org_ref']).importCustomers();
    expect(externalOrganizationScopeOf(undeclared.definition)).toBe('undeclared');
    const own = await federation(['id', 'organization_id']).importCustomers();
    expect(externalOrganizationScopeOf(own.definition)).toBe('walled');
  });
});

describe('an organization scope the import cannot apply is refused, and nothing is saved', () => {
  it.each<[string, unknown, string]>([
    ['a column the table does not have', { organizationScope: { column: 'tenant' } }, "names column 'tenant'"],
    [
      'a column the import leaves out',
      { organizationScope: { column: 'org_ref' }, excludeColumns: ['org_ref'] },
      "names column 'org_ref'",
    ],
    [
      'a column `rename` gives another field name',
      { organizationScope: { column: 'org_ref' }, rename: { org_ref: 'branch' } },
      "'rename' names it 'branch'",
    ],
    ['a word it does not know', { organizationScope: 'private' }, "'organizationScope' is 'shared'"],
    ['null', { organizationScope: null }, "'organizationScope' is 'shared'"],
    ['no column', { organizationScope: {} }, "'organizationScope' is 'shared'"],
  ])('%s', async (_what, opts, sentence) => {
    const { importCustomers, saved } = federation(['id', 'org_ref']);
    await expect(importCustomers(opts)).rejects.toMatchObject({
      code: 'EXTERNAL_IMPORT_ERROR',
      status: 400,
      message: expect.stringContaining(sentence),
    });
    expect(saved).toEqual([]);
  });

  it('an unreadable scope is refused before the remote is read', async () => {
    const { importCustomers, introspected } = federation(['id']);
    await expect(importCustomers({ organizationScope: 'private' })).rejects.toThrow();
    expect(introspected()).toBe(0);
  });
});

describe('the remote tables list names a table\'s own organization column', () => {
  it.each([
    [['id', 'organization_id'], { organizationColumn: 'organization_id' }],
    [['id', 'OrganizationId'], { organizationColumn: 'OrganizationId' }],
    [['id', 'org_ref'], {}],
  ])('%j', async (columns, named) => {
    const [table] = await federation(columns).service.listRemoteTables('erp');
    expect(table).toEqual({ name: 'customers', columnCount: 2, ...named });
  });
});
