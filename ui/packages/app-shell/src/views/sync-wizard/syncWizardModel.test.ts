// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * objectstack#32064 — what the sync wizard proposes from a table, and the four
 * items it writes. The items are judged by the platform's own schemas and by
 * the build's own rules for a synced mapping, so a rule that moves turns this
 * file red instead of a customer's publish.
 */

import { describe, expect, it } from 'vitest';
import { lintDuplicateFieldLabels } from '@objectstack/lint';
import { defineStack } from '@objectstack/spec';
import { injectedSystemColumnDefs, MappingSchema, ObjectSchema } from '@objectstack/spec/data';
import { BUILTIN_SYSTEM_FIELD_LABEL_LOCALES, JobSchema, translateObject } from '@objectstack/spec/system';
import { loadHanRomanizer } from '@object-ui/react';

import {
  canSync,
  deletedChoices,
  deletedColumnOf,
  PLATFORM_COLUMN_LABELS,
  nameClashes,
  draftColumns,
  proposeSource,
  stepOfRefusal,
  syncItems,
  syncNames,
  tellApart,
  watermarkColumnOf,
  type RemoteBinding,
  type SyncChoices,
} from './syncWizardModel';

/** The columns of a draft whose digits are written on its fields, for short; the server says them beside. */
const columnsOf = (
  fields: Record<string, { type: string; label?: string; precision?: number; scale?: number }>, columnMap?: Record<string, string>, lowest?: Record<string, number>,
) => draftColumns(
  Object.fromEntries(Object.entries(fields).map(([name, { type, label }]) => [name, { type, ...(label === undefined ? {} : { label }) }])),
  columnMap,
  { digits: Object.fromEntries(Object.entries(fields).flatMap(([name, { precision, scale }]) => (scale === undefined ? [] : [[name, { ...(precision === undefined ? {} : { precision }), scale }]]))), lowest },
);
const ORDERS = columnsOf({
  order_no: { type: 'number', label: 'Order No', scale: 0 },
  customer: { type: 'text', label: 'Customer' },
  amount: { type: 'number', label: 'Amount', precision: 12, scale: 2 },
  created_on: { type: 'date', label: 'Created On' },
  updated_at: { type: 'datetime', label: 'Updated At' },
  is_deleted: { type: 'boolean', label: 'Is Deleted' },
});
const REGIONS = columnsOf({ region_no: { type: 'number', label: 'Region No', scale: 0 }, title: { type: 'text' } });

/** The draft of `Customers(id, CustomerId, FullName, UpdatedAt)`, as the server names its fields. */
const CUSTOMER_MAP = { CustomerId: 'customer_id', FullName: 'full_name', UpdatedAt: 'updated_at' };
const CUSTOMERS = columnsOf({
  id: { type: 'number', scale: 0 }, customer_id: { type: 'number', scale: 0 }, full_name: { type: 'text' }, updated_at: { type: 'datetime' },
}, CUSTOMER_MAP);

/**
 * Per table: what the server drafts from it, and what the wizard writes from
 * that draft. The same block is in
 * `packages/qa/dogfood/test/sync-wizard-tables.dogfood.test.ts`, which publishes
 * these items on a booted stack and reads the rows they bring in. A change to
 * one copy is a change to both.
 */
const SHAPES = {
  customers: {
    draft: {
      primaryKey: ['id'], external: { remoteName: 'Customers', columnMap: { CustomerId: 'id', FullName: 'full_name', UpdatedAt: 'updated_at' } },
      fields: { id: { type: 'number', label: 'Customer Id' }, full_name: { type: 'text', label: 'Full Name' }, updated_at: { type: 'datetime', label: 'Updated At' } },
      digits: { id: { scale: 0 } },
    },
    items: [
      { name: 'syncwiz_customers_source', label: 'Customers (ERP)', datasource: 'erp', external: { remoteName: 'Customers', columnMap: { CustomerId: 'id', FullName: 'full_name', UpdatedAt: 'updated_at' } }, sharingModel: 'private', fields: { id: { type: 'number', label: 'Customer Id', precision: 15, scale: 0 }, full_name: { type: 'text', label: 'Full Name' }, updated_at: { type: 'datetime', label: 'Updated At' } } },
      { name: 'syncwiz_customers', label: 'Customers', managedBy: 'synced', sharingModel: 'public_read', fields: { customer_id: { type: 'number', label: 'Customer Id', precision: 15, scale: 0 }, full_name: { type: 'text', label: 'Full Name' }, source_updated_at: { type: 'datetime', label: 'Updated At' } } },
      { name: 'syncwiz_customers_sync', label: 'Customers', targetObject: 'syncwiz_customers', mode: 'upsert', upsertKey: ['customer_id'], fieldMapping: [{ source: 'id', target: 'customer_id' }, { source: 'full_name', target: 'full_name' }, { source: 'updated_at', target: 'source_updated_at' }], datasourceSource: { object: 'syncwiz_customers_source', watermark: { field: 'updated_at', start: '1900-01-01T00:00:00.000Z' }, deletePolicy: 'ignore' } },
      { name: 'syncwiz_customers_sync_job', label: 'Customers', schedule: { type: 'cron', expression: '0 * * * *', timezone: 'UTC' }, pull: { mapping: 'syncwiz_customers_sync' } },
    ],
  },
  orders: {
    draft: {
      primaryKey: ['id'], external: { remoteName: 'orders' },
      fields: { id: { type: 'number', label: 'Id' }, source_id: { type: 'number', label: 'Source Id' }, name: { type: 'text', label: 'Name' }, updated_at: { type: 'datetime', label: 'Updated At' } },
      digits: { id: { scale: 0 }, source_id: { scale: 0 } },
    },
    items: [
      { name: 'syncwiz_orders_source', label: 'orders (ERP)', datasource: 'erp', external: { remoteName: 'orders', columnMap: { id: 'id' } }, sharingModel: 'private', fields: { id: { type: 'number', label: 'Id', precision: 15, scale: 0 }, source_id: { type: 'number', label: 'Source Id', scale: 0 }, name: { type: 'text', label: 'Name' }, updated_at: { type: 'datetime', label: 'Updated At' } } },
      { name: 'syncwiz_orders', label: 'orders', managedBy: 'synced', sharingModel: 'public_read', fields: { source_id_2: { type: 'number', label: 'Id', precision: 15, scale: 0 }, source_id: { type: 'number', label: 'Source Id', scale: 0 }, name: { type: 'text', label: 'Name' }, source_updated_at: { type: 'datetime', label: 'Updated At' } } },
      { name: 'syncwiz_orders_sync', label: 'orders', targetObject: 'syncwiz_orders', mode: 'upsert', upsertKey: ['source_id_2'], fieldMapping: [{ source: 'id', target: 'source_id_2' }, { source: 'source_id', target: 'source_id' }, { source: 'name', target: 'name' }, { source: 'updated_at', target: 'source_updated_at' }], datasourceSource: { object: 'syncwiz_orders_source', watermark: { field: 'updated_at', start: '1900-01-01T00:00:00.000Z' }, deletePolicy: 'ignore' } },
      { name: 'syncwiz_orders_sync_job', label: 'orders', schedule: { type: 'cron', expression: '0 * * * *', timezone: 'UTC' }, pull: { mapping: 'syncwiz_orders_sync' } },
    ],
  },
  parts: {
    draft: {
      primaryKey: ['id'], external: { remoteName: 'parts' },
      fields: { id: { type: 'number', label: 'Id' }, code: { type: 'text', label: 'Code' }, name: { type: 'text', label: 'Name' }, updated_at: { type: 'datetime', label: 'Updated At' } },
      digits: { id: { scale: 0 } },
    },
    items: [
      { name: 'syncwiz_parts_source', label: 'parts (ERP)', datasource: 'erp', external: { remoteName: 'parts', columnMap: { id: 'source_id', code: 'id' } }, sharingModel: 'private', fields: { source_id: { type: 'number', label: 'Id', scale: 0 }, id: { type: 'text', label: 'Code' }, name: { type: 'text', label: 'Name' }, updated_at: { type: 'datetime', label: 'Updated At' } } },
      { name: 'syncwiz_parts', label: 'parts', managedBy: 'synced', sharingModel: 'public_read', fields: { source_id: { type: 'number', label: 'Id', scale: 0 }, code: { type: 'text', label: 'Code' }, name: { type: 'text', label: 'Name' }, source_updated_at: { type: 'datetime', label: 'Updated At' } } },
      { name: 'syncwiz_parts_sync', label: 'parts', targetObject: 'syncwiz_parts', mode: 'upsert', upsertKey: ['code'], fieldMapping: [{ source: 'source_id', target: 'source_id' }, { source: 'id', target: 'code' }, { source: 'name', target: 'name' }, { source: 'updated_at', target: 'source_updated_at' }], datasourceSource: { object: 'syncwiz_parts_source', watermark: { field: 'updated_at', start: '1900-01-01T00:00:00.000Z' }, deletePolicy: 'ignore' } },
      { name: 'syncwiz_parts_sync_job', label: 'parts', schedule: { type: 'cron', expression: '0 * * * *', timezone: 'UTC' }, pull: { mapping: 'syncwiz_parts_sync' } },
    ],
  },
  partcodes: {
    draft: {
      primaryKey: ['id'], external: { remoteName: 'parts' },
      fields: { id: { type: 'number', label: 'Id' }, code: { type: 'text', label: 'Code' }, name: { type: 'text', label: 'Name' }, updated_at: { type: 'datetime', label: 'Updated At' } },
      digits: { id: { scale: 0 } },
    },
    items: [
      { name: 'syncwiz_partcodes_source', label: 'parts (ERP)', datasource: 'erp', external: { remoteName: 'parts', columnMap: { id: 'source_id', code: 'id' } }, sharingModel: 'private', fields: { id: { type: 'text', label: 'Code' }, name: { type: 'text', label: 'Name' }, updated_at: { type: 'datetime', label: 'Updated At' } } },
      { name: 'syncwiz_partcodes', label: 'parts', managedBy: 'synced', sharingModel: 'public_read', fields: { code: { type: 'text', label: 'Code' }, name: { type: 'text', label: 'Name' }, source_updated_at: { type: 'datetime', label: 'Updated At' } } },
      { name: 'syncwiz_partcodes_sync', label: 'parts', targetObject: 'syncwiz_partcodes', mode: 'upsert', upsertKey: ['code'], fieldMapping: [{ source: 'id', target: 'code' }, { source: 'name', target: 'name' }, { source: 'updated_at', target: 'source_updated_at' }], datasourceSource: { object: 'syncwiz_partcodes_source', watermark: { field: 'updated_at', start: '1900-01-01T00:00:00.000Z' }, deletePolicy: 'ignore' } },
      { name: 'syncwiz_partcodes_sync_job', label: 'parts', schedule: { type: 'cron', expression: '0 * * * *', timezone: 'UTC' }, pull: { mapping: 'syncwiz_partcodes_sync' } },
    ],
  },
  users: {
    draft: {
      primaryKey: ['id'], external: { remoteName: 'users' },
      fields: { id: { type: 'number', label: 'Id' }, name: { type: 'text', label: 'Name' }, del_flag: { type: 'text', label: 'Del Flag' }, update_time: { type: 'datetime', label: 'Update Time' } },
      digits: { id: { scale: 0 } },
    },
    items: [
      { name: 'syncwiz_users_source', label: 'users (ERP)', datasource: 'erp', external: { remoteName: 'users', columnMap: { id: 'id' } }, sharingModel: 'private', fields: { id: { type: 'number', label: 'Id', precision: 15, scale: 0 }, name: { type: 'text', label: 'Name' }, del_flag: { type: 'text', label: 'Del Flag' }, update_time: { type: 'datetime', label: 'Update Time' } } },
      { name: 'syncwiz_users', label: 'users', managedBy: 'synced', sharingModel: 'public_read', fields: { source_id: { type: 'number', label: 'Id', precision: 15, scale: 0 }, name: { type: 'text', label: 'Name' }, del_flag: { type: 'text', label: 'Del Flag' }, update_time: { type: 'datetime', label: 'Update Time' } } },
      { name: 'syncwiz_users_sync', label: 'users', targetObject: 'syncwiz_users', mode: 'upsert', upsertKey: ['source_id'], fieldMapping: [{ source: 'id', target: 'source_id' }, { source: 'name', target: 'name' }, { source: 'del_flag', target: 'del_flag' }, { source: 'update_time', target: 'update_time' }], datasourceSource: { object: 'syncwiz_users_source', watermark: { field: 'update_time', start: '1900-01-01T00:00:00.000Z' }, deletePolicy: 'mark', full: true } },
      { name: 'syncwiz_users_sync_job', label: 'users', schedule: { type: 'cron', expression: '0 * * * *', timezone: 'UTC' }, pull: { mapping: 'syncwiz_users_sync' } },
    ],
  },
  regions: {
    draft: {
      primaryKey: ['id'], external: { remoteName: 'regions' },
      fields: { id: { type: 'number', label: 'Id' }, name: { type: 'text', label: 'Name' } },
      digits: { id: { scale: 0 } },
    },
    items: [
      { name: 'syncwiz_regions_source', label: 'regions (ERP)', datasource: 'erp', external: { remoteName: 'regions', columnMap: { id: 'id' } }, sharingModel: 'private', fields: { id: { type: 'number', label: 'Id', precision: 15, scale: 0 }, name: { type: 'text', label: 'Name' } } },
      { name: 'syncwiz_regions', label: 'regions', managedBy: 'synced', sharingModel: 'public_read', fields: { source_id: { type: 'number', label: 'Id', precision: 15, scale: 0 }, name: { type: 'text', label: 'Name' } } },
      { name: 'syncwiz_regions_sync', label: 'regions', targetObject: 'syncwiz_regions', mode: 'upsert', upsertKey: ['source_id'], fieldMapping: [{ source: 'id', target: 'source_id' }, { source: 'name', target: 'name' }], datasourceSource: { object: 'syncwiz_regions_source', watermark: { field: 'id', start: -999999999999999 }, deletePolicy: 'ignore', full: true } },
      { name: 'syncwiz_regions_sync_job', label: 'regions', schedule: { type: 'cron', expression: '0 * * * *', timezone: 'UTC' }, pull: { mapping: 'syncwiz_regions_sync' } },
    ],
  },
  invoices: {
    draft: {
      primaryKey: ['billing_document'], external: { remoteName: 'A_BillingDocument', columnMap: { BillingDocument: 'billing_document', TotalNetAmount: 'total_net_amount', LastChangeDateTime: 'last_change_date_time' } },
      fields: { billing_document: { type: 'text', label: 'Billing Document' }, total_net_amount: { type: 'number', label: 'Total Net Amount' }, last_change_date_time: { type: 'datetime', label: 'Last Change Date Time' } },
    },
    items: [
      { name: 'syncwiz_invoices_source', label: 'A_BillingDocument (ERP)', datasource: 'sap', external: { remoteName: 'A_BillingDocument', columnMap: { BillingDocument: 'id', TotalNetAmount: 'total_net_amount', LastChangeDateTime: 'last_change_date_time' } }, sharingModel: 'private', fields: { id: { type: 'text', label: 'Billing Document' }, total_net_amount: { type: 'number', label: 'Total Net Amount' }, last_change_date_time: { type: 'datetime', label: 'Last Change Date Time' } } },
      { name: 'syncwiz_invoices', label: 'A_BillingDocument', managedBy: 'synced', sharingModel: 'public_read', fields: { billing_document: { type: 'text', label: 'Billing Document' }, total_net_amount: { type: 'number', label: 'Total Net Amount' }, last_change_date_time: { type: 'datetime', label: 'Last Change Date Time' } } },
      { name: 'syncwiz_invoices_sync', label: 'A_BillingDocument', targetObject: 'syncwiz_invoices', mode: 'upsert', upsertKey: ['billing_document'], fieldMapping: [{ source: 'id', target: 'billing_document' }, { source: 'total_net_amount', target: 'total_net_amount' }, { source: 'last_change_date_time', target: 'last_change_date_time' }], datasourceSource: { object: 'syncwiz_invoices_source', watermark: { field: 'last_change_date_time', start: '1900-01-01T00:00:00.000Z' }, deletePolicy: 'ignore' } },
      { name: 'syncwiz_invoices_sync_job', label: 'A_BillingDocument', schedule: { type: 'cron', expression: '0 * * * *', timezone: 'UTC' }, pull: { mapping: 'syncwiz_invoices_sync' } },
    ],
  },
};

function choices(columns: typeof ORDERS, key: string[], over: Partial<SyncChoices> = {}): SyncChoices {
  const p = proposeSource(columns, key);
  return {
    datasource: 'erp', external: { remoteName: 'orders' }, fields: p.fields, keyColumn: p.keyColumn!, watermarkColumn: watermarkColumnOf(p)!, full: p.full,
    deletedColumn: p.deletedColumn, label: 'Orders', name: 'crm_orders', sourceLabel: 'Orders (ERP)', cadence: 'hour',
    timezone: 'Asia/Shanghai', deleted: 'keep', sharingModel: 'public_read', ...over,
  };
}

/** The build's own judgement of a hand-written sync, over the four items: it throws where the build refuses. */
function build(items: ReturnType<typeof judged>) {
  const { source, target, mapping, job } = items;
  return defineStack({
    manifest: { id: 'com.example.crm', namespace: 'crm', version: '1.0.0', type: 'app', name: 'CRM' },
    datasources: [{ name: 'erp', driver: 'sqlite', config: { filename: 'erp.db' }, schemaMode: 'external', external: {} }],
    objects: [source, target], mappings: [mapping], jobs: [job],
  } as never);
}

function judged(c: SyncChoices) {
  const items = syncItems(c);
  const [source, target, mapping, job] = items.map((i) => i.item as Record<string, any>);
  const problems = [ObjectSchema.safeParse(source), ObjectSchema.safeParse(target), MappingSchema.safeParse(mapping), JobSchema.safeParse(job)]
    .flatMap((r) => r.error?.issues ?? []);
  return { problems, source, target, mapping, job };
}

describe('what the wizard proposes', () => {
  it('the primary key, the column a change is usually named by, and the deletion flag', () => {
    expect(proposeSource(ORDERS, ['order_no'])).toMatchObject({ keyColumn: 'order_no', changeColumn: 'updated_at', full: false, deletedColumn: 'is_deleted' });
  });

  it('no key from a composite one, and none from an amount', () => {
    expect(proposeSource(ORDERS, ['order_no', 'customer']).keyColumn).toBeNull();
    expect(proposeSource(ORDERS, ['amount']).keyColumn).toBeNull();
  });

  it('refuses a key of several columns only where it is told to, and never a key of one', () => {
    const open = (key: string[], refuse?: boolean) => { const p = proposeSource(ORDERS, key, refuse); return [canSync(p), p.jointKey]; };
    expect(open(['order_no', 'customer'])).toEqual([true, undefined]);
    expect(open(['order_no', 'customer'], true)).toEqual([false, ['order_no', 'customer']]);
    expect(open(['order_no'], true)).toEqual([true, undefined]);
  });

  it('asks which date it is when several fit and none has a usual name', () => {
    const p = proposeSource(columnsOf({ code: { type: 'text' }, start: { type: 'date' }, end: { type: 'date' } }), ['code']);
    expect([p.changeColumn, p.full, canSync(p)]).toEqual([null, false, true]);
  });

  it('does not take a sole date for the change column by its type: a creation date never moves', () => {
    const p = proposeSource(columnsOf({ code: { type: 'text' }, created_at: { type: 'datetime' } }), ['code']);
    expect([p.changeColumn, p.full, canSync(p)]).toEqual([null, false, true]);
  });

  it('no deletion flag from a text column: its \'0\' would mark the record deleted', () => {
    const flag = (type: string) => proposeSource(columnsOf({ code: { type: 'text' }, del_flag: { type } }), ['code']).deletedColumn;
    expect(['text', 'boolean', 'number', 'datetime'].map(flag)).toEqual([null, 'del_flag', 'del_flag', 'del_flag']);
  });

  it('offers as the deletion flag what could tell a deleted record, and never a column every record fills', () => {
    const p = proposeSource(ORDERS, ['order_no']);
    expect(deletedChoices(p).map((c) => c.column)).toEqual(['amount', 'created_on', 'is_deleted']);
    expect(deletedChoices({ ...p, changeColumn: 'created_on' }).map((c) => c.column)).toEqual(['amount', 'updated_at', 'is_deleted']);
    expect(deletedChoices({ ...p, full: true, steadyColumn: 'created_on' }).map((c) => c.column)).toEqual(['amount', 'updated_at', 'is_deleted']);
    // Taken for the reads later, a flag is one no more.
    expect(deletedColumnOf(p)).toBe('is_deleted');
    expect(deletedColumnOf({ ...p, deletedColumn: 'created_on' })).toBe('created_on');
    expect(deletedColumnOf({ ...p, deletedColumn: 'created_on', changeColumn: 'created_on' })).toBeNull();
  });

  describe('a source whose columns are named in Chinese', () => {
    /** Columns as the server drafts them: a romanised field name, and the source's own name beside it. */
    const han = (...cols: [remote: string, column: string, type: string][]) => columnsOf(
      Object.fromEntries(cols.map(([, column, type]) => [column, { type, ...(type === 'number' ? { scale: 0 } : {}) }])),
      Object.fromEntries(cols.map(([remote, column]) => [remote, column])),
    );
    const KEY: [string, string, string] = ['编号', 'bian_hao', 'number'];
    const CREATED: [string, string, string] = ['创建时间', 'chuang_jian_shi_jian', 'datetime'];
    const proposed = (...cols: [string, string, string][]) => {
      const p = proposeSource(han(KEY, CREATED, ...cols), ['bian_hao']);
      return [p.changeColumn, p.deletedColumn];
    };

    it('takes the change column and the deletion flag by the source\'s own names', () => {
      expect(proposed(['更新时间', 'geng_xin_shi_jian', 'datetime'], ['是否删除', 'shi_fou_shan_chu', 'boolean']))
        .toEqual(['geng_xin_shi_jian', 'shi_fou_shan_chu']);
    });

    it.each(['修改时间', '最后修改时间', '最后更新时间', '更新日期', '更新時間'])('knows %s as the change column', (name) => {
      expect(proposed([name, 'x', 'datetime'])).toEqual(['x', null]);
    });

    it.each(['删除标记', '删除标志', '已删除', '刪除標記'])('knows %s as the deletion flag', (name) => {
      expect(proposed([name, 'x', 'number'])).toEqual([null, 'x']);
    });

    it('knows 删除时间 as the deletion flag, and never as the change column', () => {
      expect(proposed(['删除时间', 'x', 'datetime'])).toEqual([null, 'x']);
    });

    it('takes neither from a creation date or a person\'s name', () => {
      expect(proposed(['更新人', 'geng_xin_ren', 'text'], ['删除人', 'shan_chu_ren', 'text'])).toEqual([null, null]);
    });

    it('no deletion flag from a text column, and no change column from one', () => {
      expect(proposed(['更新时间', 'x', 'text'], ['是否删除', 'y', 'text'])).toEqual([null, null]);
    });

    it('an English name wins where a table has both, wherever it stands', () => {
      expect(proposed(
        ['更新时间', 'geng_xin_shi_jian', 'datetime'], ['是否删除', 'shi_fou_shan_chu', 'boolean'],
        ['gmt_modified', 'gmt_modified', 'datetime'], ['is_removed', 'is_removed', 'boolean'],
      )).toEqual(['gmt_modified', 'is_removed']);
    });
  });

  it('no key from a number that declares more digits than a sync copies exactly', () => {
    expect(proposeSource(columnsOf({ no: { type: 'number', precision: 20, scale: 0 } }), ['no']).keyColumn).toBeNull();
  });

  it('labels a reader can tell apart: from the platform\'s own, and from each other', () => {
    const columns = columnsOf({
      code: { type: 'text', label: 'Code' }, created_at: { type: 'datetime', label: 'Created At' }, owner: { type: 'text', label: 'Owner' },
      order_no: { type: 'text', label: 'Order No' }, orderno: { type: 'text', label: 'Order No' },
    });
    const { fields } = tellApart(proposeSource(columns, ['code']), (label) => `${label} (source)`);
    expect(fields.map((f) => f.label)).toEqual(['Code', 'Created At (source)', 'Owner (source)', 'Order No', 'Order No (orderno)']);
  });

  it('names a publish refuses: the platform\'s in any language, and one name twice', () => {
    const { fields } = proposeSource(columnsOf({
      a: { type: 'text', label: ' 更新时间 ' }, b: { type: 'text', label: 'Owner' }, c: { type: 'text', label: 'Code' },
      d: { type: 'text', label: 'Code ' }, e: { type: 'text', label: 'Title' }, f: { type: 'text', label: '' }, g: { type: 'text', label: '' },
    }), []);
    expect([...nameClashes(fields, { keyColumn: null })]).toEqual([['a', 'platform'], ['c', 'column'], ['d', 'column'], ['b', 'platform']]);
    expect(nameClashes(tellApart({ ...proposeSource([], []), fields: fields.slice(0, 5) }, (label) => `${label} (source)`).fields, { keyColumn: null }).size).toBe(0);
  });

  it('a name is refused exactly where a publish refuses an item of the sync', () => {
    const marked = (label: Partial<Record<'code' | 'title' | 'owner_id' | 'created_at' | 'removed', string>>, brought: string[], deleted: 'mark' | 'keep' = 'mark') => {
      const typeOf = { code: 'text', title: 'text', owner_id: 'text', created_at: 'datetime', removed: 'boolean' };
      const { fields: all } = proposeSource(columnsOf(Object.fromEntries(Object.entries(typeOf).map(([name, type]) => [name, { type, label: label[name as keyof typeof label] ?? `My ${name}` }]))), ['code']);
      const fields = all.map((f) => ({ ...f, include: brought.includes(f.column) }));
      const used = fields.filter((f) => f.include || f.column === 'code');
      const flag = deleted === 'mark' ? fields.find((f) => f.column === 'removed') : undefined;
      const clashes = nameClashes(used, { keyColumn: 'code', flag });
      const objects = syncItems(choices(ORDERS, ['order_no'], { fields, keyColumn: 'code', watermarkColumn: 'code', full: true, deletedColumn: 'removed', deleted })).filter((i) => i.type === 'object').map((i) => i.item);
      expect(lintDuplicateFieldLabels({ objects }).length > 0).toBe(clashes.size > 0);
      return [...clashes];
    };
    // The flag is on the source object alone, where it is not brought in.
    expect(marked({ title: 'Gone', removed: 'Gone' }, ['title'])).toEqual([['title', 'column'], ['removed', 'column']]);
    expect(marked({ title: 'Gone', removed: 'Gone' }, ['title'], 'keep')).toEqual([]);
    expect(marked({ title: 'Gone', removed: 'Gone' }, [])).toEqual([]);
    expect(marked({ removed: '负责人' }, [])).toEqual([['removed', 'platform']]);
    expect(marked({ removed: '创建时间' }, [])).toEqual([['removed', 'platform']]);
    // The source's own `created_at` stands in the place of the platform's there, and is read in every language while it keeps that one's name.
    expect(marked({ created_at: 'Made', removed: '创建时间' }, ['created_at'])).toEqual([]);
    expect(marked({ created_at: 'Created At', removed: '创建时间' }, ['created_at']).map(([column]) => column)).toEqual(['created_at', 'removed']);
    // The synced object has no owner, so the source's own owner may be called so.
    expect(marked({ owner_id: 'Owner' }, ['owner_id'])).toEqual([]);
    expect(marked({ title: 'Owner' }, ['title'])).toEqual([['title', 'platform']]);
  });

  it('a web service has no source object, so only the synced object takes a name', () => {
    const { fields } = proposeSource(columnsOf({ a: { type: 'text', label: 'Owner' }, b: { type: 'text', label: 'Created By' } }), []);
    expect([...nameClashes(fields)]).toEqual([['b', 'platform']]);
    expect(lintDuplicateFieldLabels({ objects: [{ name: 'crm_a', managedBy: 'synced', fields: { a: { type: 'text', label: 'Owner' } } }] })).toEqual([]);
  });

  it('the platform\'s labels are those a reader is served, in each language', () => {
    // The two objects a sync writes: a federated one carries an owner too.
    const name = 'crm_orders';
    const visible = [{ name, managedBy: 'synced', fields: {} }, { name, datasource: 'erp', external: { remoteName: 'orders' }, fields: {} }]
      .flatMap((object) => Object.entries(injectedSystemColumnDefs(object)).filter(([, def]) => !def.hidden));
    const served: Record<string, Set<string>> = {};
    for (const [column, def] of visible) served[column] = new Set([def.label as string]);
    for (const locale of BUILTIN_SYSTEM_FIELD_LABEL_LOCALES) {
      const { fields } = translateObject<{ name: string; fields: Record<string, { label?: string }> }>({ name, fields: Object.fromEntries(visible) }, {}, { locale });
      for (const [column, f] of Object.entries(fields)) served[column].add(f.label!);
    }
    expect(Object.fromEntries(Object.entries(PLATFORM_COLUMN_LABELS).map(([column, labels]) => [column, new Set(labels)]))).toEqual(served);
    for (const [column, def] of visible) expect(PLATFORM_COLUMN_LABELS[column][0]).toBe(def.label);
    expect(visible.slice(0, 4).map(([column]) => column).sort()).toEqual(['created_at', 'created_by', 'updated_at', 'updated_by']);
  });

  it('a field of its own for each column, where the platform writes the column\'s name itself', () => {
    const p = proposeSource(columnsOf({ id: { type: 'number', scale: 0 }, source_id: { type: 'text' }, updated_at: { type: 'datetime' } }), ['id']);
    expect(p.fields.map((f) => f.field)).toEqual(['source_id_2', 'source_id', 'source_updated_at']);
  });

  it('a table with no date is read whole each time, cut on its own whole-number key', () => {
    const p = proposeSource(REGIONS, ['region_no']);
    expect([p.full, watermarkColumnOf(p), canSync(p)]).toEqual([true, 'region_no', true]);
  });

  it('a table with a text key and no whole number or date cannot be synced yet', () => {
    const codes = columnsOf({ code: { type: 'text' }, title: { type: 'text' }, rate: { type: 'number', precision: 8, scale: 4 } });
    expect(canSync(proposeSource(codes, ['code']))).toBe(false);
  });
});

describe('the four items', () => {
  it.each<[string, SyncChoices]>([
    ['changes only', choices(ORDERS, ['order_no'])],
    ['changes only, deletes by the flag', choices(ORDERS, ['order_no'], { deleted: 'mark' })],
    ['changes only, deletes by absence', choices(ORDERS, ['order_no'], { deleted: 'mark', deletedColumn: null })],
    ['the whole table, cut on the key', choices(REGIONS, ['region_no'])],
    ['the whole table, cut on the key, deletes marked', choices(REGIONS, ['region_no'], { deleted: 'mark' })],
    ['the whole table, cut on a date', choices(ORDERS, ['order_no'], { full: true, watermarkColumn: 'created_on' })],
    ['columns the draft renamed, keyed beside an `id`', choices(CUSTOMERS, ['customer_id'])],
  ])('pass the platform\'s schemas and the build\'s rules: %s', (_, c) => {
    const items = judged(c);
    expect(items.problems).toEqual([]);
    expect(() => build(items)).not.toThrow();
    // The build does judge these items: a key of more digits than a sync copies exactly is refused.
    const key = items.mapping.fieldMapping.find((m: { target: string }) => m.target === items.mapping.upsertKey[0]).source;
    const wide = { ...items.source, fields: { ...items.source.fields, [key]: { ...items.source.fields[key], type: 'number', scale: 0, precision: 20 } } };
    expect(() => build({ ...items, source: wide })).toThrow(/source_key_not_exact/);
  });

  it('declare a compared whole number exactly, and keep an amount\'s decimals', () => {
    const { source, target, mapping } = judged(choices(ORDERS, ['order_no']));
    expect(source.fields.id).toEqual({ type: 'number', label: 'Order No', precision: 15, scale: 0 });
    expect(target.fields.amount).toEqual({ type: 'number', label: 'Amount', precision: 12, scale: 2 });
    // A column named like one of the platform's own is kept beside it, not merged into it.
    expect(target.fields).toHaveProperty('source_updated_at');
    expect(mapping.datasourceSource).not.toHaveProperty('full');
  });

  it('bind the table and its columns as the draft does, with the key under `id` and another `id` out of its way', () => {
    const { source, mapping } = judged(choices(CUSTOMERS, ['customer_id'], { external: { remoteSchema: 'Sales', remoteName: 'Customers', columnMap: CUSTOMER_MAP } }));
    expect(source.external).toEqual({
      remoteSchema: 'Sales', remoteName: 'Customers',
      columnMap: { id: 'source_id', CustomerId: 'id', FullName: 'full_name', UpdatedAt: 'updated_at' },
    });
    expect(Object.keys(source.fields)).toEqual(['source_id', 'id', 'full_name', 'updated_at']);
    expect(mapping.fieldMapping).toContainEqual({ source: 'source_id', target: 'source_id' });
    expect(mapping.fieldMapping).toContainEqual({ source: 'id', target: 'customer_id' });
  });

  it('move a left-out `id` away from the chosen key too', () => {
    const c = choices(CUSTOMERS, ['customer_id']);
    const { source } = judged({ ...c, fields: c.fields.map((f) => ({ ...f, include: f.column !== 'id' })) });
    expect(source.external.columnMap.id).toBe('source_id');
    expect(source.fields).not.toHaveProperty('source_id');
  });

  it('start a read at the lowest number the column can hold, or in 1900', () => {
    const start = (c: SyncChoices) => judged(c).mapping.datasourceSource.watermark;
    expect(start(choices(REGIONS, ['region_no']))).toEqual({ field: 'id', start: -999_999_999_999_999 });
    const short = columnsOf({ no: { type: 'number', precision: 4, scale: 0 } });
    expect(start(choices(short, ['no']))).toEqual({ field: 'id', start: -9999 });
    const narrow = columnsOf({ no: { type: 'number', scale: 0 } }, {}, { no: -2147483648 });
    expect(start(choices(narrow, ['no']))).toEqual({ field: 'id', start: -2147483648 });
    expect(start(choices(ORDERS, ['order_no'], { full: true, watermarkColumn: 'created_on' }))).toEqual({ field: 'created_on', start: '1900-01-01' });
  });

  it('bring in the key and the compared column even when they are switched off', () => {
    const c = choices(ORDERS, ['order_no']);
    const { target } = judged({ ...c, fields: c.fields.map((f) => ({ ...f, include: false })) });
    expect(Object.keys(target.fields)).toEqual(['order_no', 'source_updated_at']);
  });

  it.each([
    ['order_no', 'order_no'], ['OrderNo', 'order_no'], ['ORDER_NO', 'order_no'],
  ])('are the same where the draft saves the key %s as `id`, and the synced field is %s', (remote, field) => {
    const fields = { title: { type: 'text', label: 'Title' }, updated_at: { type: 'datetime', label: 'Updated At' } };
    const key = { type: 'number', label: 'Order No', scale: 0 };
    const over = { external: { remoteName: 'orders' } };
    const columnMap = (name: string): Record<string, string> => (remote === name ? {} : { [remote]: name });
    const before = columnMap('order_no');
    const now = choices(columnsOf({ id: key, ...fields }, columnMap('id')), ['id'], over);
    expect(now.fields.map((f) => f.field)).toEqual([field, 'title', 'source_updated_at']);
    expect(syncItems(now)).toEqual(syncItems(choices(columnsOf({ order_no: key, ...fields }, before), ['order_no'], over)));
  });

  it('are named from the object', () => {
    const { job, mapping } = judged(choices(ORDERS, ['order_no']));
    expect([mapping.name, job.name, job.pull.mapping]).toEqual([syncNames('crm_orders').mapping, syncNames('crm_orders').job, mapping.name]);
  });
});

it('a refusal opens the step its choice was made on', () => {
  expect(stepOfRefusal('job', '')).toBe(2);
  expect(stepOfRefusal('mapping', 'datasourceSource.deletePolicy')).toBe(2);
  expect(stepOfRefusal('mapping', 'datasourceSource.watermark')).toBe(1);
  expect(stepOfRefusal('object', 'fields.id')).toBe(1);
});

describe('the items for the tables the dogfood run pulls', () => {
  const MADE: Record<keyof typeof SHAPES, { over?: Partial<SyncChoices>; leftOut?: string }> = {
    customers: {}, orders: {}, parts: { over: { keyColumn: 'code' } }, partcodes: { over: { keyColumn: 'code' }, leftOut: 'id' },
    users: { over: { deleted: 'mark' } }, regions: {}, invoices: { over: { datasource: 'sap', watermarkColumn: 'last_change_date_time' } },
  };

  it.each(Object.keys(SHAPES) as Array<keyof typeof SHAPES>)('%s', (shape) => {
    const { draft, items } = SHAPES[shape];
    const { over, leftOut } = MADE[shape];
    const external: RemoteBinding = draft.external;
    const c = choices(draftColumns(draft.fields, external.columnMap, 'digits' in draft ? draft : {}), draft.primaryKey, {
      external, label: external.remoteName, sourceLabel: `${external.remoteName} (ERP)`, name: `syncwiz_${shape}`, timezone: 'UTC', ...over,
    });
    const made = syncItems({ ...c, fields: c.fields.map((f) => ({ ...f, include: f.include && f.column !== leftOut })) });
    expect(made.map((m) => m.type)).toEqual(['object', 'object', 'mapping', 'job']);
    expect(made.map((m) => m.item)).toEqual(items);
  });

  // The server's own answers. `service-datasource` pins the same pairs on its side (`key-own-name-46593.test.ts`), so a
  // change of either rule turns a test red: change both rules and both lists together.
  it.each([
    ['order_no', 'order_no'], ['OrderNo', 'order_no'], ['ORDER_NO', 'order_no'], ['customerID', 'customer_id'], ['ERPCode', 'erp_code'],
    ['Order No', 'order_no'], ['order-no', 'order_no'], ['1st_no', '_1st_no'], ['2024 No', '_2024_no'], ['_key', '_key'], ['_Key', 'key'],
    ['order__no', 'order__no'], ['Order__No', 'order_no'], ['no_', 'no_'], [`k${'_long'.repeat(16)}`, `k${'_long'.repeat(16)}`],
    [`K${'Long'.repeat(20)}`, `k${'_long'.repeat(20)}`], ['Größe', 'gr_e'], ['订单编号', 'dingdan_bianhao'], ['订单No', 'dingdan_no'],
    ['1号订单', 'n_1_hao_dingdan'], ['ＫＥＹ', 'key'], ['订单编号'.repeat(12), Array(4).fill('dingdan_bianhao').join('_')],
  ])('the key %s gets back the name the server gives that column where it is no key', async (remote, name) => {
    await loadHanRomanizer();
    expect(proposeSource(columnsOf({ id: { type: 'text' } }, { [remote]: 'id' }), ['id']).fields[0].field).toBe(name);
  });
});
