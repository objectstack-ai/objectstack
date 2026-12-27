// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#43516] An external MySQL table whose key is a uuid kept in a `BINARY(16)`
 * column. The import drafted the key as a `file` field and marked nothing for
 * review, and an object with a lookup over such a column did not validate.
 *
 * The columns are spelled as the SQL driver reports them;
 * `sql-driver-43139-mysql-binary-uuid.test.ts` pins that on a live MySQL.
 */

import '@objectstack/driver-sql'; // its first load is paid here, not inside a clocked case
import { describe, expect, it } from 'vitest';
import type { IntrospectedColumn, IntrospectedSchema } from '@objectstack/spec/contracts';
import { ExternalDatasourceService } from '../external-datasource-service.js';

const column = (name: string, type: string, more: Partial<IntrospectedColumn> = {}): IntrospectedColumn =>
  ({ name, type, nullable: true, primaryKey: false, ...more });

const COLUMNS = [
  column('id', 'binary(16)', { primaryKey: true }),
  column('parent', 'binary(16)'),
  column('digest', 'binary(32)'),
  column('address', 'varbinary'),
];

const serviceOver = (objects: unknown[] = []) =>
  new ExternalDatasourceService({
    introspect: async () => ({ dialect: 'mysql', tables: { acct: { name: 'acct', indexes: [], columns: COLUMNS } } }) as unknown as IntrospectedSchema,
    getDatasource: async (name: string) => ({ name, schemaMode: 'external' }) as never,
    listObjects: async () => objects,
    getObject: async (name: string) => objects.find((object) => (object as { name: string }).name === name),
  } as never);

const validate = (fields: Record<string, unknown>) =>
  serviceOver([{ name: 'shop_acct', datasource: 'shop', external: { remoteName: 'acct' }, fields }]).validateObject('shop_acct');

describe('[#43516] a MySQL BINARY(16) column in an import and a validation', () => {
  it('is drafted as text and marked for review; other bytes are drafted as before', async () => {
    const draft = await serviceOver().generateObjectDraft('shop', 'acct');
    const types = Object.fromEntries(Object.entries(draft.definition.fields as Record<string, { type: string }>).map(([name, field]) => [name, field.type]));
    expect(types).toEqual({ id: 'text', parent: 'text', digest: 'file', address: 'file' });
    expect(draft.primaryKey).toEqual(['id']);
    expect(draft.review.map((entry) => entry.column)).toEqual(['id', 'parent']);
  });

  it('backs a lookup, and a text key with a warning', async () => {
    expect(await validate({ parent: { type: 'lookup', reference: 'shop_acct' } })).toMatchObject({ ok: true, diffs: [] });
    expect(await validate({ parent: { type: 'text' } })).toMatchObject({ ok: true, diffs: [{ kind: 'type_mismatch', column: 'parent', severity: 'warning' }] });
  });

  // `onMismatch: 'fail'` stops the start on an error: an object imported earlier has `file` here.
  it('answers a warning, not an error, for the field an earlier import drafted', async () => {
    expect(await validate({ parent: { type: 'file' } })).toMatchObject({ ok: true, diffs: [{ column: 'parent', expected: 'file', severity: 'warning' }] });
    expect(await validate({ digest: { type: 'lookup', reference: 'shop_acct' } })).toMatchObject({ ok: false, diffs: [{ column: 'digest', severity: 'error' }] });
  });
});
