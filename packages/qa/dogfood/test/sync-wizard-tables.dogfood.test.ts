// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.
//
// [ADR-0153 D11, #32064] What the Studio sync wizard writes for a remote table
// brings the table's rows in, on a REAL booted stack: the table list → the
// object draft → the four items the wizard makes of it → the metadata doors →
// one pull → the rows. A save accepts all four items for each table here, so a
// mistake in them shows only once the pull runs; that is why the shapes are
// pinned on a pull.
//
// `SHAPES` is also in the wizard's own unit test,
// `ui/packages/app-shell/src/views/sync-wizard/syncWizardModel.test.ts`, which
// asks the model for these items. A change to one copy is a change to both.

import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createODataDriverPlugin } from '@objectstack/driver-odata';
import { ExternalDatasourceServicePlugin, registerDatasourceAdminRoutes } from '@objectstack/service-datasource';
import { defineStack } from '@objectstack/spec';
import { bootStack, type VerifyStack } from '@objectstack/verify';

const HOST = 'com.dogfood.syncwizard';
const BASE = 'com.dogfood.syncwizardbase';

/** Per table: what the server drafts from it, and what the wizard writes from that draft. */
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
const TABLES = `
  create table orders (id integer primary key, source_id integer, name text, updated_at datetime);
  insert into orders values (1, 7, 'a', '2026-01-01 00:00:00'), (2, 7, 'b', '2026-01-02 00:00:00'), (3, 8, 'c', '2026-01-03 00:00:00');
  create table parts (id integer primary key, code text, name text, updated_at datetime);
  insert into parts values (1, 'P1', 'a', '2026-01-01 00:00:00'), (2, 'P2', 'b', '2026-01-02 00:00:00');
  create table Customers (CustomerId integer primary key, FullName text, UpdatedAt datetime);
  insert into Customers values (1, 'a', '2026-01-01 00:00:00'), (2, 'b', '2026-01-02 00:00:00');
  create table users (id integer primary key, name text, del_flag char(1), update_time datetime);
  insert into users values (1, 'a', '0', '2026-01-01 00:00:00'), (2, 'b', '0', null), (3, 'c', '2', '2026-01-02 00:00:00');
  create table regions (id integer primary key, name text);
  insert into regions values (1, 'a'), (0, 'zero'), (-5, 'below zero');`;

/** An OData v2 service shaped like SAP's. It ignores every filter, as a service may: the engine applies them again. */
const SAP_METADATA = `<edmx:Edmx xmlns:edmx="http://schemas.microsoft.com/ado/2007/06/edmx" Version="1.0">
<edmx:DataServices xmlns:m="http://schemas.microsoft.com/ado/2007/08/dataservices/metadata" m:DataServiceVersion="2.0">
<Schema xmlns="http://schemas.microsoft.com/ado/2008/09/edm" Namespace="API">
<EntityType Name="Doc"><Key><PropertyRef Name="BillingDocument"/></Key>
<Property Name="BillingDocument" Type="Edm.String" Nullable="false"/><Property Name="TotalNetAmount" Type="Edm.Double"/><Property Name="LastChangeDateTime" Type="Edm.DateTimeOffset"/></EntityType>
<EntityType Name="Item"><Key><PropertyRef Name="BillingDocument"/><PropertyRef Name="BillingDocumentItem"/></Key>
<Property Name="BillingDocument" Type="Edm.String" Nullable="false"/><Property Name="BillingDocumentItem" Type="Edm.String" Nullable="false"/></EntityType>
<EntityContainer Name="C" m:IsDefaultEntityContainer="true"><EntitySet Name="A_BillingDocument" EntityType="API.Doc"/><EntitySet Name="A_BillingDocumentItem" EntityType="API.Item"/></EntityContainer>
</Schema></edmx:DataServices></edmx:Edmx>`;
const sapService = createODataDriverPlugin({
  name: 'sap', version: '2.0', serviceRoot: 'https://sap.example.test/API/',
  fetch: async (url) => (url.endsWith('$metadata')
    ? new Response(SAP_METADATA, { headers: { 'content-type': 'application/xml' } })
    : new Response(JSON.stringify({ d: { results: [1, 2, 3].map((n) => ({ BillingDocument: `9000000${n}`, TotalNetAmount: n * 10, LastChangeDateTime: `2026-01-0${n}T00:00:00Z` })) } }), { headers: { 'content-type': 'application/json' } })),
});

/** The datasource doors, which the harness does not mount by itself. */
const datasourceRoutes = {
  name: 'dogfood.datasource-admin-routes',
  version: '1.0.0',
  optionalDependencies: ['com.objectstack.server.hono'],
  init: async (ctx: { getService(name: string): unknown }) => {
    registerDatasourceAdminRoutes(ctx.getService('http.server') as never, ctx as never, '/api/v1');
  },
};

/** The type of each of a shape's four items, in their order. */
const TYPES = ['object', 'object', 'mapping', 'job'];

let dir = '';
let stack: VerifyStack | undefined;
let token = '';

async function call(method: string, path: string, body?: unknown): Promise<any> {
  const res = await stack!.apiAs(token, method, path, body);
  const answer = await res.json().catch(() => null) as any;
  expect(res.ok, `${method} ${path}: ${res.status} ${JSON.stringify(answer)}`).toBe(true);
  return answer?.data ?? answer;
}
const find = async (object: string, where: Record<string, unknown> = {}): Promise<any[]> =>
  (await stack!.kernel.getServiceAsync('objectql') as any).find(object, { where, context: { isSystem: true } });

beforeAll(async () => {
  dir = mkdtempSync(join(tmpdir(), 'dogfood-sync-wizard-'));
  const filename = join(dir, 'erp.db');
  const db = new DatabaseSync(filename);
  db.exec(TABLES);
  db.close();
  stack = await bootStack(defineStack({
    manifest: { id: HOST, namespace: 'syncwiz', version: '0.0.0', type: 'app', name: 'Sync wizard fixture' },
    datasources: [{
      name: 'erp', label: 'ERP', driver: 'sqlite', schemaMode: 'external', config: { filename },
      external: { allowWrites: false, validation: { onMismatch: 'warn', checkOnBoot: false } },
    }, {
      name: 'sap', label: 'SAP', driver: 'sap', schemaMode: 'external', config: {},
      external: { allowWrites: false, validation: { onMismatch: 'warn', checkOnBoot: false } },
    }],
  } as never) as never, {
    automation: true, extraPlugins: [sapService, new ExternalDatasourceServicePlugin(), datasourceRoutes],
  } as never);
  token = await stack.signIn();
  await call('POST', '/packages', { id: BASE, name: 'syncwiz', namespace: 'syncwiz', version: '1.0.0', type: 'module', dependencies: { [HOST]: '*' } });
});
afterAll(async () => {
  await stack?.stop();
  rmSync(dir, { recursive: true, force: true });
});

/** The server's draft, the wizard's items for it, one pull. */
async function sync(shape: keyof typeof SHAPES): Promise<{ run: any; rows: any[] }> {
  const { draft: expected, items } = SHAPES[shape];
  const table = expected.external.remoteName;
  const { draft } = await call('POST', `/datasources/${items[0].datasource}/object-draft`, { table });
  expect({ primaryKey: draft.primaryKey, external: draft.definition.external, fields: draft.definition.fields, digits: draft.digits }).toEqual(expected);
  for (const [i, item] of items.entries()) await call('PUT', `/meta/${TYPES[i]}/${item.name}?package=${BASE}`, item);
  const target = items[1].name;
  const { runId } = await call('POST', '/automation/_sync-run', { package: BASE, job: items[3].name });
  for (const end = Date.now() + 10_000; Date.now() < end; await new Promise((r) => setTimeout(r, 25))) {
    const [run] = await find('sys_sync_run', { id: runId });
    if (run && run.status !== 'running') return { run, rows: await find(target) };
  }
  throw new Error(`the pull of ${table} did not end`);
}

describe('a table the sync wizard is pointed at', () => {
  it('whose columns are not field names comes in under its own names, its key too, which the draft saves as `id`', async () => {
    const { run, rows } = await sync('customers');
    expect(run).toMatchObject({ status: 'completed', created_count: 2 });
    expect(rows.map((r) => [r.customer_id, r.full_name]).sort()).toEqual([[1, 'a'], [2, 'b']]);
  });

  it('that has both `id` and `source_id` keeps them apart, and every row', async () => {
    const { run, rows } = await sync('orders');
    expect(run).toMatchObject({ status: 'completed', created_count: 3 });
    expect(rows.map((r) => [r.source_id_2, r.source_id]).sort()).toEqual([[1, 7], [2, 7], [3, 8]]);
  });

  it('keyed on another column than its `id` brings both in', async () => {
    const { run, rows } = await sync('parts');
    expect(run).toMatchObject({ status: 'completed', created_count: 2 });
    expect(rows.map((r) => [r.code, r.source_id, r.name]).sort()).toEqual([['P1', 1, 'a'], ['P2', 2, 'b']]);
  });

  it('keyed on another column reads that one also where its `id` is left out', async () => {
    const { run, rows } = await sync('partcodes');
    expect(run).toMatchObject({ status: 'completed', created_count: 2 });
    expect(rows).toHaveLength(2);
  });

  it('with a text deletion flag marks no record it still has, and counts one with an empty change time', async () => {
    const { run, rows } = await sync('users');
    expect(run).toMatchObject({ status: 'completed', created_count: 2, marked_deleted_count: 0, skipped_null_watermark: 1 });
    expect(rows.map((r) => [r.name, r.del_flag, r._sync_deleted_at ?? null]).sort()).toEqual([['a', '0', null], ['c', '2', null]]);
  });

  it('of an OData service, which a plugin driver serves, comes in the same way', async () => {
    const { run, rows } = await sync('invoices');
    expect(run).toMatchObject({ status: 'completed', created_count: 3 });
    expect(rows.map((r) => [r.billing_document, r.total_net_amount]).sort()).toEqual([['90000001', 10], ['90000002', 20], ['90000003', 30]]);
  });

  it('of an OData service with a key of several columns says so in its draft, which the wizard refuses', async () => {
    const { draft } = await call('POST', '/datasources/sap/object-draft', { table: 'A_BillingDocumentItem' });
    expect(draft.primaryKey).toEqual(['billing_document', 'billing_document_item']);
  });

  it('cut on its key brings in the keys below zero', async () => {
    const { run, rows } = await sync('regions');
    expect(run).toMatchObject({ status: 'completed', created_count: 3 });
    expect(rows.map((r) => r.source_id).sort((a, b) => a - b)).toEqual([-5, 0, 1]);
  });
});
