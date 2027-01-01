// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#45994] A `bit` column of more than one bit, and PostgreSQL's `bit varying`,
 * are imported as text: the import drafted a yes/no whatever the width, whose
 * filter found no record, or not every one that reads Yes.
 *
 * An object drafted earlier keeps its yes/no field when its table is imported
 * again, and still validates.
 *
 * The columns are spelled as the SQL driver reports them;
 * `external-bit-text-45994.test.ts` pins that on a live PostgreSQL and MySQL.
 */

import '@objectstack/driver-sql'; // the first load of each is paid here, not inside a clocked case
import '@objectstack/driver-sqlite-wasm';
import { describe, expect, it } from 'vitest';
import type { IntrospectedColumn, IntrospectedSchema } from '@objectstack/spec/contracts';
import { ExternalDatasourceService } from '../external-datasource-service.js';

const column = (name: string, type: string, more: Partial<IntrospectedColumn> = {}): IntrospectedColumn =>
  ({ name, type, nullable: true, primaryKey: false, ...more });

const COLUMNS = [
  column('id', 'integer', { primaryKey: true }),
  column('active', 'bit'),
  column('flags', 'bit(8)'),
  column('mask', 'bit varying'),
];

const serviceOver = (dialect: string, objects: Array<Record<string, unknown>> = []) => {
  const saved: Array<Record<string, unknown>> = [];
  const service = new ExternalDatasourceService({
    introspect: async () => ({ dialect, tables: { parts: { name: 'parts', indexes: [], columns: COLUMNS } } }) as unknown as IntrospectedSchema,
    getDatasource: async (name: string) => ({ name, schemaMode: 'external' }) as never,
    listObjects: async () => objects,
    getObject: async (name: string) => objects.find((object) => object.name === name),
    persistObject: async (_name: string, definition: Record<string, unknown>) => void saved.push(definition),
  } as never);
  return { service, saved };
};
const typesOf = (definition: Record<string, unknown>) =>
  Object.fromEntries(Object.entries(definition.fields as Record<string, { type: string }>).map(([name, field]) => [name, field.type]));

const earlier = (type: string) => ({
  name: 'parts', datasource: 'shop', external: { remoteName: 'parts' },
  fields: { id: { type: 'number' }, active: { type: 'boolean' }, flags: { type }, mask: { type: 'text' } },
});

describe.each(['postgres', 'mysql'])('[#45994] a column of several bits in an import, %s', (dialect) => {
  it('is drafted and catalogued as text, and one bit as a yes/no', async () => {
    const { service } = serviceOver(dialect);
    const draft = await service.generateObjectDraft('shop', 'parts');
    expect(typesOf(draft.definition)).toEqual({ id: 'number', active: 'boolean', flags: 'text', mask: 'text' });
    expect(draft.review).toEqual([]);
    const catalog = await service.refreshCatalog('shop');
    expect(Object.fromEntries(catalog.tables[0]!.columns.map((c) => [c.name, c.suggestedFieldType]))).toMatchObject({ active: 'boolean', flags: 'text', mask: 'text' });
  });

  it.each(['boolean', 'toggle'])('an object drafted earlier keeps its %s field, validates, and is told what to change', async (type) => {
    const { service, saved } = serviceOver(dialect, [earlier(type)]);
    expect(await service.validateObject('parts')).toMatchObject({ ok: true, diffs: [{ column: 'flags', expected: type, severity: 'warning' }] });
    const { review } = await service.importObject('shop', 'parts', {});
    expect(typesOf(saved[0]!)).toEqual({ id: 'number', active: 'boolean', flags: type, mask: 'text' });
    expect(review.filter((entry) => entry.column === 'flags')).toEqual([{ column: 'flags', remoteType: 'bit(8)', note: expect.stringContaining("change the field's type to 'text'") }]);
  });

  it('an object that has the column as text by now stays text', async () => {
    const { service, saved } = serviceOver(dialect, [earlier('text')]);
    expect(await service.validateObject('parts')).toMatchObject({ ok: true, diffs: [] });
    await service.importObject('shop', 'parts', {});
    expect(typesOf(saved[0]!).flags).toBe('text');
  });
});
