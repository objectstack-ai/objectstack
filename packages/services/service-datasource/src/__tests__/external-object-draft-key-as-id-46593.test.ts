// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#46593] The key column of an external table is drafted and imported as the
 * field `id`. Under its own name every row lists `id: null`, and no record can
 * be opened, edited or created. Where no column is given the field, the review
 * says why and what to do. The live databases are measured in
 * `packages/qa/dogfood/test/external-key-not-id-46593.dogfood.test.ts`.
 */

import { describe, expect, it } from 'vitest';
// The service can load this driver inside a case: the first load is paid here, outside a case's time limit.
import '@objectstack/driver-sql';
import type { GenerateDraftOpts, ImportObjectOpts, IntrospectedColumn, IntrospectedSchema } from '@objectstack/spec/contracts';
import { ObjectSchema } from '@objectstack/spec/data';
import { ExternalDatasourceService } from '../external-datasource-service.js';

const col = (name: string, type = 'text'): IntrospectedColumn => ({ name, type, nullable: true, primaryKey: false });
const key = (name: string, type = 'text'): IntrospectedColumn => ({ name, type, nullable: false, primaryKey: true });

type Definition = { external: { columnMap?: Record<string, string> }; fields: Record<string, { type: string; label: string; required?: boolean }> };

/** The federation service over one table `orders` of `columns`, and what its imports saved. */
function over(columns: IntrospectedColumn[], dialect = 'postgres', newKeyMaker?: 'database' | 'uuid' | 'none') {
  const saved = new Map<string, Record<string, unknown>>();
  const service = new ExternalDatasourceService({
    introspect: async () => ({ dialect, tables: { orders: { name: 'orders', indexes: [], columns, ...(newKeyMaker ? { newKeyMaker } : {}) } } }) as unknown as IntrospectedSchema,
    getDatasource: async (name) => ({ name, schemaMode: 'external' }),
    getObject: async (name) => saved.get(name) as never,
    listObjects: async () => [...saved.values()] as never,
    persistObject: async (name, definition) => { saved.set(name, structuredClone(definition)); },
  });
  const read = (d: { definition: Record<string, unknown>; review: Array<{ column: string; remoteType: string; note: string }> }) => {
    const { external, fields } = d.definition as unknown as Definition;
    return { columnMap: external.columnMap, names: Object.keys(fields), fields, review: d.review };
  };
  return {
    saved,
    draft: async (opts?: GenerateDraftOpts) => service.generateObjectDraft('erp', 'orders', opts),
    read: async (opts?: GenerateDraftOpts) => read(await service.generateObjectDraft('erp', 'orders', opts)),
    import: async (opts?: ImportObjectOpts) => read(await service.importObject('erp', 'orders', opts)),
  };
}

describe('a key of one column is saved as `id`', () => {
  it.each([
    ['text', key('order_no'), 'text', 'Order No'],
    ['a number', key('order_no', 'integer'), 'number', 'Order No'],
    ['a uuid', key('order_no', 'uuid'), 'text', 'Order No'],
    ['upper case', key('ORDER_NO'), 'text', 'Order No'],
    ['Chinese', key('订单编号'), 'text', '订单编号'],
    ['a name nothing can be spelled from', key('Имя'), 'text', 'Имя'],
  ])('%s', async (_, column, type, label) => {
    const { draft, read, import: run } = over([column, col('title')]);
    const drafted = await read();
    expect(drafted.names).toEqual(['id', 'title']);
    expect(drafted.fields.id).toEqual({ type, label });
    expect(drafted.columnMap).toEqual({ [column.name]: 'id' });
    expect(drafted.review).toEqual([{ column: column.name, remoteType: column.type, note: expect.stringMatching(/key of table 'orders'.*saved as 'id'/) }]);

    const { definition, primaryKey, source } = await draft();
    expect(primaryKey).toEqual(['id']);
    expect(source).toContain(`'${column.name}': 'id'`);
    expect(ObjectSchema.safeParse(definition).success).toBe(true);

    const imported = await run();
    expect(imported.columnMap).toEqual(drafted.columnMap);
    expect(imported.review).toEqual(drafted.review);
  });

  it('nothing is said or mapped where the key is named `id` already', async () => {
    expect(await over([key('id', 'integer'), col('title')]).read()).toMatchObject({ names: ['id', 'title'], columnMap: undefined, review: [] });
  });

  it('a key the caller names, for a table that declares none', async () => {
    const drafted = await over([col('order_no'), col('title')]).read({ primaryKey: ['order_no'] });
    expect(drafted.columnMap).toEqual({ order_no: 'id' });
  });

  it('leaves its own name free for another column that spells it', async () => {
    const drafted = await over([key('OrderNo'), col('order_no')]).read();
    expect(drafted.columnMap).toEqual({ OrderNo: 'id' });
    expect(drafted.names).toEqual(['id', 'order_no']);
  });

  it('an OData key keeps its name: that driver answers it as `id` itself', async () => {
    const drafted = await over([key('OrderID', 'Edm.String'), col('Title', 'Edm.String')], 'odata-v4').read();
    expect(drafted.columnMap).toEqual({ OrderID: 'order_id', Title: 'title' });
    expect(drafted.review).toEqual([]);
  });
});

describe('the caller\'s own `rename` wins', () => {
  it('for the key', async () => {
    const drafted = await over([key('order_no'), col('title')]).read({ rename: { order_no: 'number' } });
    expect(drafted.columnMap).toEqual({ order_no: 'number' });
    expect(drafted.review).toMatchObject([{ column: 'order_no', note: expect.stringMatching(/names it 'number'.*no record can be opened.*"id"/) }]);
  });

  it('for another column named `id`, with nothing to say', async () => {
    const drafted = await over([key('order_no'), col('legacy_no')]).read({ rename: { legacy_no: 'id' } });
    expect(drafted.columnMap).toEqual({ legacy_no: 'id' });
    expect(drafted.review).toEqual([]);
  });

  it('and frees `id` for the key where it moves the column that has it', async () => {
    const drafted = await over([key('order_no'), col('id', 'integer')]).read({ rename: { id: 'line_id' } });
    expect(drafted.columnMap).toEqual({ order_no: 'id', id: 'line_id' });
    expect(drafted.names).toEqual(['id', 'line_id']);
  });
});

describe('nothing is mapped by guess, and the review says what to do', () => {
  it.each<[string, IntrospectedColumn[], ImportObjectOpts, string, RegExp]>([
    ['a key of two columns', [key('order_no'), key('line', 'integer'), col('title')], {}, 'orders',
      /table 'orders' is 2 columns \('order_no', 'line'\).*no record can be opened.*rename: \{ "<column>": "id" \}.*lists only/],
    ['a key of two columns, one of them `id`', [key('tenant'), key('id'), col('title')], {}, 'orders',
      /table 'orders' is 2 columns \('tenant', 'id'\).*by its column 'id' alone/],
    ['no key', [col('order_no'), col('title')], {}, 'orders', /table 'orders' has no primary key.*rename: \{ "<column>": "id" \}.*lists only/],
    ['another column that is `id`', [key('order_no'), col('id', 'integer')], {}, 'order_no',
      /table 'orders'.*another column is 'id' already.*rename: \{ "id": "<another name>", "order_no": "id" \}/],
    ['another column spelled `ID`', [key('order_no'), col('ID', 'integer')], {}, 'order_no', /rename: \{ "ID": /],
    ['a key left out of the import', [key('order_no'), col('title')], { excludeColumns: ['order_no'] }, 'order_no', /not imported.*import it too/],
    ['a key that is the organization', [key('org'), col('title')], { organizationScope: { column: 'org' } }, 'org', /saved as 'organization_id'/],
  ])('%s', async (_, columns, opts, named, says) => {
    const imported = await over(columns).import(opts);
    expect(Object.values(imported.columnMap ?? {}).filter((field) => field === 'id')).toEqual(imported.columnMap?.ID ? ['id'] : []);
    expect(imported.review).toHaveLength(1);
    expect(imported.review[0]).toMatchObject({ column: named, note: expect.stringMatching(says) });
  });

  it('a table with no key and a column `id` is keyed by that one, as before', async () => {
    expect((await over([col('id'), col('title')]).import()).review).toEqual([]);
  });
});

describe('an object imported earlier is not rewritten', () => {
  it('keeps the field it gave the key, and the review says how to repair it', async () => {
    const { saved, import: run } = over([key('order_no'), col('title')]);
    saved.set('orders', {
      name: 'orders', datasource: 'erp', external: { remoteName: 'orders' },
      fields: { order_no: { type: 'text', label: 'Order No' }, title: { type: 'text', label: 'Title' } },
    });
    const again = await run();
    expect(again.names).toEqual(['order_no', 'title']);
    expect(again.columnMap).toBeUndefined();
    expect(again.review).toMatchObject([{ column: 'order_no', note: expect.stringMatching(/earlier import saved it as 'order_no'.*delete the object/) }]);
  });

  it('and one imported under this rule stays as it is', async () => {
    const { import: run } = over([key('order_no'), col('title')]);
    const first = await run();
    expect(await run()).toEqual(first);
  });

  it.each<[string, IntrospectedColumn[], Record<string, string>]>([
    ['the key', [key('order_no'), col('title')], { order_no: 'id' }],
    ['the key, and the column that was `id`', [key('order_no'), col('id', 'integer')], { id: 'line_id', order_no: 'id' }],
  ])('a repeated import whose `rename` gives `id` to %s has nothing to say', async (_, columns, rename) => {
    const { import: run } = over(columns);
    const first = await run({ rename });
    expect(first.review).toEqual([]);
    expect(await run({ rename })).toEqual(first);
  });

  it('and one that took the key by itself says no wrong thing when it is then named', async () => {
    const { import: run } = over([key('order_no'), col('title')]);
    await run();
    const named = await run({ rename: { order_no: 'id' } });
    expect(named.names).toEqual(['id', 'title']);
    expect(named.review).toEqual([]);
  });
});

describe('a create owes the key where nobody else makes a right one', () => {
  it.each<[string, IntrospectedColumn, 'database' | 'uuid' | 'none' | undefined, true | undefined]>([
    ['a text key with a name of its own', key('order_no'), 'none', true],
    ['a number key', key('order_no', 'integer'), 'none', true],
    ['a number key that is called `id`', key('id', 'integer'), 'none', true],
    ['a date key', key('order_day', 'date'), 'none', true],
    ['a text key that is called `id`', key('id'), 'none', undefined],
    ['a text key that is called `ID`', key('ID'), 'none', undefined],
    ['a key the database makes', key('order_no', 'integer'), 'database', undefined],
    ['a uuid', key('order_no', 'uuid'), 'uuid', undefined],
    ['a driver that does not say', key('order_no'), undefined, undefined],
  ])('%s', async (_, column, maker, required) => {
    const service = over([column, col('title')], 'postgres', maker);
    const { definition, source } = await service.draft();
    expect((definition as unknown as Definition).fields.id?.required).toBe(required);
    expect(source.includes('required: true')).toBe(required === true);
    expect(() => ObjectSchema.parse(definition)).not.toThrow();
    expect((await service.import()).fields.id?.required).toBe(required);
  });

  it('a column that is no key and is renamed to `id` is not one', async () => {
    const drafted = await over([col('order_no'), col('title')], 'postgres', 'none').read({ rename: { order_no: 'id' } });
    expect(drafted.fields.id!.required).toBeUndefined();
  });

  it('nor is one the caller names as the key of a table that declares none', async () => {
    const drafted = await over([col('order_no'), col('title')], 'postgres', 'none').read({ primaryKey: ['order_no'] });
    expect(drafted.columnMap).toEqual({ order_no: 'id' });
    expect(drafted.fields.id!.required).toBeUndefined();
  });

  it('an object imported earlier is not made to ask for it, and keeps what was set on it', async () => {
    const { saved, import: run } = over([key('order_no'), col('title')], 'postgres', 'none');
    await run();
    const stored = saved.get('orders') as unknown as Definition;
    delete stored.fields.id!.required;
    expect((await run()).fields.id!.required).toBeUndefined();
    (saved.get('orders') as unknown as Definition).fields.id!.required = true;
    expect((await run()).fields.id!.required).toBe(true);
  });
});
