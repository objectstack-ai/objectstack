// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * A remote table named in Chinese, and one named in a script nothing can spell,
 * drafts to fields a person can read, tell apart and find again.
 *
 * Each such column used to draft as `_`, `__2`, `__3` with labels '', '2', '3',
 * and the table as the object `_`: the remote names were kept in
 * `external.columnMap` alone, where no screen shows them.
 *
 * The tables are real SQLite ones, introspected by the real driver, and the
 * imported object is read back through that driver: a name the binding cannot
 * carry would answer empty columns here. `@objectstack/driver-sql` resolves to
 * its build, the service to `src/`.
 *
 * The console's half of the promise, that the same label typed into Studio gives
 * the same name, is pinned on the shared rule
 * (`packages/types/src/slug-han.test.ts`) and in
 * `ui/packages/react/src/slugHan.test.ts`.
 */

import { readFileSync } from 'node:fs';

import { afterEach, describe, expect, it } from 'vitest';
import { SqlDriver } from '@objectstack/driver-sql';
import { ObjectSchema } from '@objectstack/spec/data';
import type { GenerateDraftOpts, ImportObjectOpts, IntrospectedSchema } from '@objectstack/spec/contracts';
import { ExternalDatasourceService } from '../external-datasource-service.js';

interface Knex {
  raw(sql: string): Promise<unknown>;
}

const opened: SqlDriver[] = [];

afterEach(async () => {
  for (const driver of opened.splice(0)) await driver.disconnect();
});

/** An in-memory remote database holding what `sql` creates. */
async function remote(...sql: string[]): Promise<SqlDriver> {
  const driver = new SqlDriver({
    client: 'better-sqlite3',
    connection: { filename: ':memory:' },
    useNullAsDefault: true,
    schemaMode: 'external',
  } as never);
  opened.push(driver);
  const { knex } = driver as unknown as { knex: Knex };
  for (const statement of sql) await knex.raw(statement);
  return driver;
}

type Definition = {
  name: string;
  label: string;
  external: { remoteName: string; columnMap?: Record<string, string> };
  fields: Record<string, { type: string; label: string }>;
};

/** The federation service over `driver`, and the objects its imports saved. */
async function over(driver: SqlDriver) {
  const schema = (await driver.introspectSchema()) as unknown as IntrospectedSchema;
  const saved = new Map<string, Definition>();
  const service = new ExternalDatasourceService({
    introspect: async () => schema,
    getDatasource: async (name) => ({ name, schemaMode: 'external' }),
    getObject: async (name) => saved.get(name) as never,
    listObjects: async () => [...saved.values()] as never,
    getNamespace: async () => 'crm',
    persistObject: async (name, definition) => {
      saved.set(name, definition as unknown as Definition);
    },
  });
  return {
    saved,
    service,
    draft: async (table: string, opts?: GenerateDraftOpts) => {
      const draft = await service.generateObjectDraft('erp', table, opts);
      return { ...draft, definition: draft.definition as unknown as Definition };
    },
    import: async (table: string, opts?: ImportObjectOpts) =>
      (await service.importObject('erp', table, opts)).definition as unknown as Definition,
  };
}

const CUSTOMERS = 'create table "客户" ("客户编号" integer primary key, "客户名称" text, "联系电话" text, "银行" text)';

describe('a table and columns named in Chinese', () => {
  it('drafts each column under its pinyin, labelled with its own name, and the table alike', async () => {
    const { draft } = await over(await remote(CUSTOMERS));
    const { definition, primaryKey, review } = await draft('客户');

    expect(definition.name).toBe('crm_kehu');
    expect(definition.label).toBe('客户');
    expect(definition.fields).toEqual({
      kehu_bianhao: { type: 'number', label: '客户编号' },
      kehu_mingcheng: { type: 'text', label: '客户名称' },
      lianxi_dianhua: { type: 'text', label: '联系电话' },
      yinhang: { type: 'text', label: '银行' },
    });
    expect(definition.external).toEqual({
      remoteName: '客户',
      columnMap: {
        客户编号: 'kehu_bianhao',
        客户名称: 'kehu_mingcheng',
        联系电话: 'lianxi_dianhua',
        银行: 'yinhang',
      },
    });
    expect(primaryKey).toEqual(['kehu_bianhao']);
    expect(review).toEqual([]);
    expect(ObjectSchema.safeParse(definition).success).toBe(true);
  });

  it('imports it as drafted with its columns\' digits, and reads and filters the remote rows through the binding', async () => {
    const driver = await remote(
      CUSTOMERS,
      `insert into "客户" values (1, '北京华星', '010-1', '工商银行'), (2, '上海远洋', '021-2', '建设银行')`,
    );
    const { draft, import: importTable } = await over(driver);
    const imported = await importTable('客户');
    const { definition, digits } = await draft('客户');
    expect(digits).toEqual({ kehu_bianhao: { scale: 0 } });
    expect(imported).toEqual({ ...definition, fields: { ...definition.fields, kehu_bianhao: { ...definition.fields.kehu_bianhao, scale: 0 } } });

    driver.registerExternalObject(imported as never);
    const all = await driver.find('crm_kehu', { orderBy: [{ field: 'kehu_bianhao', order: 'desc' }] } as never);
    expect(all.map((row) => row.kehu_mingcheng)).toEqual(['上海远洋', '北京华星']);
    const one = await driver.find('crm_kehu', { where: { yinhang: '工商银行' } } as never);
    expect(one).toMatchObject([{ kehu_bianhao: 1, kehu_mingcheng: '北京华星', lianxi_dianhua: '010-1' }]);
  });

  it('names a table as the sync wizard names the object it proposes for it', async () => {
    // `SyncWizard.test.tsx` (app-shell) pins the wizard's identifier for this
    // table, and takes these columns as the draft it proposes from.
    const { draft } = await over(await remote('create table "订单表" ("订单编号" integer primary key, "客户名称" text)'));
    const { definition } = await draft('订单表');
    expect(definition.name).toBe('crm_dingdan_biao');
    expect(definition.external.columnMap).toEqual({ 订单编号: 'dingdan_bianhao', 客户名称: 'kehu_mingcheng' });
  });

  it('keeps the Latin part of a mixed name as it was spelled, and a name that fits as it is', async () => {
    const { draft } = await over(
      await remote('create table orders (id integer primary key, "客户ID" integer, "订单OrderDate" text, "金额USD" real, "2024年销售" real, "OrderId" text, status_code text)'),
    );
    const { definition } = await draft('orders');

    expect(definition.name).toBe('crm_orders');
    expect(definition.label).toBe('Orders');
    expect(Object.entries(definition.fields).map(([name, f]) => [name, f.label])).toEqual([
      ['id', 'Id'],
      ['kehu_id', '客户ID'],
      ['dingdan_order_date', '订单OrderDate'],
      ['jine_usd', '金额USD'],
      ['n_2024_nian_xiaoshou', '2024年销售'],
      ['order_id', 'Order Id'],
      ['status_code', 'Status Code'],
    ]);
  });
});

describe('names that would meet', () => {
  it('numbers two columns read alike, and leaves the name to the column that already has it', async () => {
    const { draft } = await over(await remote('create table t ("客户" text, "客戶" text, kehu text)'));
    const { definition, review } = await draft('t');

    expect(definition.external.columnMap).toEqual({ 客户: 'kehu_2', 客戶: 'kehu_3' });
    expect(definition.fields.kehu).toEqual({ type: 'text', label: 'Kehu' });
    expect(definition.fields.kehu_2.label).toBe('客户');
    expect(definition.fields.kehu_3.label).toBe('客戶');
    expect(review.map((r) => r.column)).toEqual(['客户', '客戶']);
  });

  it('names a column the same whichever others are imported with it', async () => {
    const { draft } = await over(await remote('create table t ("客户" text, "客戶" text, "Имя" text, kehu text)'));
    const whole = (await draft('t')).definition.external.columnMap!;

    for (const column of ['客戶', 'Имя']) {
      const alone = (await draft('t', { includeColumns: [column] })).definition.external.columnMap;
      expect(alone).toEqual({ [column]: whole[column] });
    }
  });

  it('takes the name a caller gives a column, labelled from that name as before', async () => {
    const { draft } = await over(await remote(CUSTOMERS));
    const { definition } = await draft('客户', { rename: { 客户名称: 'customer_name' } });
    expect(definition.fields.customer_name).toEqual({ type: 'text', label: 'Customer Name' });
    expect(definition.external.columnMap!['客户名称']).toBe('customer_name');
  });
});

it('reads names with one exact version of the dictionary, so an install cannot move a name', () => {
  const manifest = JSON.parse(readFileSync(new URL('../../package.json', import.meta.url), 'utf8'));
  expect(manifest.dependencies['pinyin-pro']).toMatch(/^\d+\.\d+\.\d+$/);
});

describe('names nothing can be spelled from', () => {
  const FORMS = 'create table "Заявки" (id integer primary key, "Имя" text, "顧客リスト" text, "%" real)';

  it('names a column by its place in the table, keeps its own name as the label, and asks for a better one', async () => {
    const { draft } = await over(await remote(FORMS));
    const { definition, review } = await draft('Заявки');

    expect(Object.entries(definition.fields).map(([name, f]) => [name, f.label])).toEqual([
      ['id', 'Id'],
      ['column_2', 'Имя'],
      ['column_3', '顧客リスト'],
      ['column_4', '%'],
    ]);
    expect(review.map((r) => r.column)).toEqual(['Имя', '顧客リスト', '%', 'Заявки']);
    expect(ObjectSchema.safeParse(definition).success).toBe(true);
  });

  it('names two such tables apart, each the same on every draft', async () => {
    const { draft } = await over(await remote(FORMS, 'create table "Клиенты" (id integer primary key)'));
    const names = [];
    for (const table of ['Заявки', 'Клиенты', 'Заявки']) names.push((await draft(table)).definition.name);

    expect(names[0]).toMatch(/^crm_table_[0-9a-f]{8}$/);
    expect(names[1]).not.toBe(names[0]);
    expect(names[2]).toBe(names[0]);
    expect((await draft('Заявки')).definition.label).toBe('Заявки');
  });
});

describe('importing a table again', () => {
  /** What an import stored under the rule that kept ASCII alone. */
  const OLD: Definition = {
    name: 'crm_clients',
    label: 'Clients',
    external: { remoteName: 'clients', columnMap: { 客户名称: '_', 联系电话: '__2', 金额USD: 'usd' } },
    fields: {
      id: { type: 'number', label: 'Id' },
      _: { type: 'text', label: '' },
      __2: { type: 'text', label: '2' },
      usd: { type: 'number', label: 'Usd' },
    },
  };
  const CLIENTS = (...added: string[]) =>
    `create table clients (${[...added, 'id integer primary key', '"客户名称" text', '"联系电话" text', '"金额USD" real'].join(', ')})`;
  const store = (saved: Map<string, Definition>, object: Definition) =>
    saved.set(object.name, { ...object, datasource: 'erp' } as Definition);

  it('keeps the names an earlier import gave the columns, and gives them their own labels', async () => {
    const { saved, import: importTable } = await over(await remote(CLIENTS()));
    store(saved, OLD);
    const again = await importTable('clients');

    expect(again.external).toEqual(OLD.external);
    expect(Object.entries(again.fields).map(([name, f]) => [name, f.label])).toEqual([
      ['id', 'Id'],
      ['_', '客户名称'],
      ['__2', '联系电话'],
      ['usd', '金额USD'],
    ]);
    expect([...saved.keys()]).toEqual(['crm_clients']);
  });

  it('keeps them too when the caller names the object, and for a name a caller gave a column', async () => {
    const { saved, import: importTable } = await over(await remote(CLIENTS()));
    store(saved, {
      ...OLD,
      name: 'crm_partners',
      external: { ...OLD.external, columnMap: { ...OLD.external.columnMap, 客户名称: 'customer_name' } },
      fields: { ...OLD.fields, customer_name: { type: 'text', label: 'Customer Name' } },
    });
    const again = await importTable('clients', { name: 'crm_partners' });
    expect(again.external.columnMap).toEqual({ 客户名称: 'customer_name', 联系电话: '__2', 金额USD: 'usd' });
  });

  it('names a column added since by the rule, clear of every kept name', async () => {
    // Before the kept columns in the table, so each would be reached first.
    const { saved, import: importTable } = await over(await remote(CLIENTS('"备注" text', 'USD real')));
    store(saved, OLD);
    const { external, fields } = await importTable('clients');

    expect(external.columnMap).toEqual({ ...OLD.external.columnMap, 备注: 'beizhu', USD: 'usd_2' });
    expect(fields.beizhu).toEqual({ type: 'text', label: '备注' });
    expect(Object.keys(fields)).toEqual(expect.arrayContaining(Object.keys(OLD.fields)));
  });

  // Listed last, as a column added to a table is: whichever is read last must not win.
  it.each([
    ['a mapped Chinese column', 'create table clients (id integer primary key, "金额USD" real, usd real)', { 金额USD: 'usd' }, 'usd'],
    ['a mapped Latin column', 'create table clients (id integer primary key, "OrderId" text, order_id text)', { OrderId: 'order_id' }, 'order_id'],
  ])('leaves a stored field to %s when a column of that very name is added', async (_, sql, columnMap, field) => {
    const { saved, import: importTable } = await over(await remote(sql));
    store(saved, {
      name: 'crm_clients',
      label: 'Clients',
      external: { remoteName: 'clients', columnMap },
      fields: { id: { type: 'number', label: 'Id' }, [field]: { type: 'text', label: 'Stored' } },
    });
    const { external, fields } = await importTable('clients');

    expect(external.columnMap).toEqual({ ...columnMap, [field]: `${field}_2` });
    expect(Object.keys(fields)).toEqual(['id', field, `${field}_2`]);
  });

  it('refreshes the object an earlier import made of a table whose name is partly Chinese', async () => {
    const { saved, import: importTable } = await over(
      await remote('create table "客户Orders" (id integer primary key, "备注" text)'),
    );
    store(saved, {
      name: 'crm_orders',
      label: 'Orders',
      external: { remoteName: '客户Orders', columnMap: { 备注: '_' } },
      fields: { id: { type: 'number', label: 'Id' }, _: { type: 'text', label: '' } },
    });
    const again = await importTable('客户Orders');

    expect([...saved.keys()]).toEqual(['crm_orders']);
    expect(again).toMatchObject({ name: 'crm_orders', label: '客户Orders', external: { columnMap: { 备注: '_' } } });
  });

  it('makes a new object where the earlier name belongs to another table', async () => {
    const { saved, import: importTable } = await over(
      await remote('create table "客户Orders" (id integer primary key)', 'create table orders (id integer primary key)'),
    );
    await importTable('orders');
    await importTable('客户Orders');
    expect([...saved].map(([name, o]) => [name, o.external.remoteName])).toEqual([
      ['crm_orders', 'orders'],
      ['crm_kehu_orders', '客户Orders'],
    ]);
  });
});
