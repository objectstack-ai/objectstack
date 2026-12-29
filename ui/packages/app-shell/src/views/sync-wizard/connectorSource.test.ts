// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/** The web service path of the sync wizard: what it offers, asks, proposes and saves. */

// Paid at collection, not inside a case's clock (check:test-source-alias).
import '@objectstack/lint';
import { describe, expect, it } from 'vitest';
import { ConnectorSourceTrialRequestSchema, type ConnectorSourceTrialReport } from '@objectstack/spec/api';
import { MappingSchema, ObjectSchema } from '@objectstack/spec/data';
import { JobSchema } from '@objectstack/spec/system';

import {
  addressOf, canTest, changeParamOf, connectorItems, keyChoices, offeredServices, proposeService, provenPaging, readActions, readOf, serviceName, subjectOf, trialRequest, untriedWay,
  type ConnectorChoices, type Service,
} from './connectorSource';
import { stepOfRefusal } from './syncWizardModel';

const rest = (over: Partial<Service> = {}): Service => ({
  name: 'orders_api', label: 'Orders', packageId: 'com.acme.crm', provider: 'rest', origin: 'declarative', state: 'ready',
  actions: [{ key: 'request', label: 'HTTP Request' }], ...over,
});
const openapi = (over: Partial<Service> = {}): Service => rest({
  name: 'orders_doc', provider: 'openapi',
  actions: [
    {
      key: 'listShopOrders', label: 'List orders', effect: 'read',
      inputSchema: { properties: {
        path: { properties: { shop: { type: 'string' } } },
        query: { properties: { region: { type: 'string' }, per_page: { type: 'integer' }, open: { type: 'boolean' }, updated_since: { type: 'string' } }, required: ['region'] },
      } },
    },
    { key: 'createOrder', label: 'Create an order', effect: 'write' },
    { key: 'searchOrders', label: 'Search orders' },
  ],
  ...over,
});
const report = (over: Partial<ConnectorSourceTrialReport> = {}): ConnectorSourceTrialReport => ({
  outcome: 'records', calls: 2, durationMs: 80, lists: [{ path: 'body.results', records: 2 }], recordsPath: 'body.results', records: 2,
  fields: [
    { name: 'id', type: 'integer', filled: 2 },
    { name: 'orderNumber', type: 'text', filled: 2 },
    { name: 'order_number', type: 'text', filled: 2 },
    { name: 'amount', type: 'integer', filled: 2 },
    { name: 'note', type: 'unknown', filled: 0 },
    { name: 'customer', type: 'object', filled: 2, problem: 'object' },
    { name: 'name', parent: 'customer', type: 'text', filled: 2, problem: 'nested' },
    { name: 'updated_at', type: 'datetime', filled: 2 },
  ],
  fieldsLeftOut: 0,
  sample: [
    { id: 1, orderNumber: 'SO-1', order_number: null, amount: 100, updated_at: '2026-12-01T00:00:00Z' },
    { id: 2, orderNumber: 'SO-2', order_number: 'x', amount: 200, updated_at: '2026-12-02T00:00:00Z' },
  ],
  keys: ['id', 'orderNumber'], changeTimes: [{ field: 'updated_at', testFrom: '2026-12-01T00:00:00.000Z' }],
  paging: { state: 'proven', style: 'page', param: 'page', nextPath: 'body.has_more' }, ...over,
});

describe('the services a package can sync from', () => {
  const names = (list: readonly Service[], scope?: Parameters<typeof offeredServices>[1]) => offeredServices(list, scope).map((s) => `${s.packageId}:${s.name}`);

  it('are the declared rest and openapi ones that are reachable and hold something to read', () => {
    expect(offeredServices([
      rest(), openapi(), rest({ name: 'chat', provider: 'mcp' }), rest({ name: 'code', origin: 'plugin' }), rest({ name: 'down', state: 'degraded' }),
      openapi({ name: 'writes', actions: [{ key: 'createOrder', label: 'Create', effect: 'write' }] }), rest({ name: 'old', provider: undefined }),
    ]).map((s) => s.name)).toEqual(['orders_api', 'orders_doc']);
  });

  it('are the package\'s own and those of the packages it depends on, one to a name', () => {
    const scope = { packageId: 'com.acme.crm', dependencies: ['com.acme.base', 'com.acme.lib'] };
    const all = [
      rest(), rest({ packageId: 'com.acme.base' }), rest({ packageId: 'com.other' }),
      rest({ name: 'shared', packageId: 'com.acme.base' }), rest({ name: 'twice', packageId: 'com.acme.base' }), rest({ name: 'twice', packageId: 'com.acme.lib' }),
    ];
    expect(names(all, scope)).toEqual(['com.acme.crm:orders_api', 'com.acme.base:shared']);
    expect(names(all)).toHaveLength(all.length);
  });
});

describe('the test read', () => {
  it('of a rest service is its address and its fixed parameters', () => {
    const read = { ...readOf(readActions(rest())[0]), path: ' /orders ', params: [{ name: 'per_page', value: '100' }, { name: '', value: '' }] };
    expect(canTest(rest(), read)).toBe(true);
    const body = trialRequest('com.acme.crm', rest(), read);
    expect(body).toEqual({ package: 'com.acme.crm', connector: 'orders_api', action: 'request', path: '/orders', query: { per_page: '100' } });
    expect(ConnectorSourceTrialRequestSchema.safeParse(body).success).toBe(true);
  });

  it('of an openapi operation sends each value as the operation declares it, and waits for the ones it needs', () => {
    const s = openapi();
    expect(readActions(s).map((a) => a.key)).toEqual(['listShopOrders']);
    const read = readOf(readActions(s)[0]);
    expect(read.params).toEqual([{ name: 'region', value: '' }]);
    expect(canTest(s, read)).toBe(false);
    expect(canTest(s, { ...read, inAddress: { shop: '7' } })).toBe(false);
    const full = { ...read, inAddress: { shop: '7' }, params: [{ name: 'region', value: 'eu' }, { name: 'per_page', value: '50' }, { name: 'open', value: 'true' }] };
    expect(canTest(s, full)).toBe(true);
    expect(trialRequest('p', s, full)).toMatchObject({ path: { shop: '7' }, query: { region: 'eu', per_page: 50, open: true } });
  });

  it('is not sent with half a parameter, no address, or a paging that lacks its parameter', () => {
    const read = { ...readOf(readActions(rest())[0]), path: '/orders' };
    expect(canTest(rest(), { ...read, path: ' ' })).toBe(false);
    expect(canTest(rest(), { ...read, params: [{ name: 'a', value: '' }] })).toBe(false);
    expect(canTest(rest(), { ...read, paging: { style: 'page', param: '', nextPath: '' } })).toBe(false);
    expect(canTest(rest(), { ...read, paging: { style: 'cursor', param: 'cursor', nextPath: '' } })).toBe(false);
    expect(canTest(rest(), { ...read, paging: { style: 'none', param: '', nextPath: '' } })).toBe(true);
  });

  it('says the paging the person chose, and nothing beside "it does not page"', () => {
    const read = { ...readOf(readActions(rest())[0]), path: '/orders', recordsPath: 'body.data' };
    expect(trialRequest('p', rest(), { ...read, paging: { style: 'offset', param: 'skip', nextPath: '' } })).toMatchObject({ recordsPath: 'body.data', paging: { style: 'offset', param: 'skip' } });
    expect(trialRequest('p', rest(), { ...read, paging: { style: 'none', param: 'page', nextPath: 'body.x' } }).paging).toEqual({ style: 'none' });
  });
});

describe('the paging that is saved', () => {
  const way = { style: 'page', param: 'page' } as const;
  const marked = { ...way, nextPath: 'body.more' } as const;
  it.each([
    [{ state: 'proven', ...marked }, 2, marked],
    // The answer says that it is everything, and where: a pull reads the same place before it asks for more.
    [{ state: 'complete', ...marked }, 1, marked],
    // It names no such place, so a pull asks for page 2 every time: that was tried, or it was not.
    [{ state: 'complete', ...way }, 2, way],
    [{ state: 'complete', ...way }, 1, null],
    // Everything today, and no word of how it pages once there is more.
    [{ state: 'complete' }, 1, null],
    [{ state: 'not_tried', style: 'none' }, 1, { style: 'none' }],
    [{ state: 'not_tried' }, 1, null],
  ] as const)('%o in %i call(s)', (paging, calls, saved) => expect(provenPaging(report({ paging, calls }))).toEqual(saved));

  it.each(['repeated', 'unknown', 'marker_missing', 'marker_is_link', 'zero_based', 'second_page_empty', 'second_page_failed'] as const)(
    '%s shows no way to every page', (state) => expect(provenPaging(report({ paging: { state, ...way } }))).toBeNull(),
  );

  it('a start the test could not check is taken on the word of the person, and nothing else is', () => {
    const paging = { state: 'second_page_failed', ...marked, startUnchecked: true } as const;
    expect(provenPaging(report({ paging }))).toBeNull();
    expect(provenPaging(report({ paging }), true)).toEqual(marked);
    for (const other of [{ ...paging, startUnchecked: undefined }, { ...paging, style: 'offset' }, { state: 'zero_based', ...way }] as const) {
      expect(provenPaging(report({ paging: other }), true)).toBeNull();
    }
  });

  it('a way nobody tried is the one to test next', () => {
    expect(untriedWay(report({ paging: { state: 'complete', ...way }, calls: 1 }))).toEqual(way);
    // The page is sent before the place that says whether there is more is read.
    expect(untriedWay(report({ paging: { state: 'complete', ...marked }, calls: 1 }))).toEqual(marked);
    for (const over of [{ paging: { state: 'complete', ...way }, calls: 2 }, { paging: { state: 'complete', style: 'cursor', param: 'cursor', nextPath: 'body.next_cursor' }, calls: 1 }, { paging: { state: 'complete' }, calls: 1 }, { paging: { state: 'repeated', ...way }, calls: 1 }] as const) {
      expect(untriedWay(report(over))).toBeNull();
    }
  });
});

describe('what is proposed from a report', () => {
  const p = proposeService(report());

  it('is every field a sync can copy, under names an object can hold', () => {
    expect(p.fields.map((f) => [f.remote, f.field, f.type, f.include])).toEqual([
      ['id', 'source_id', 'number', true], ['orderNumber', 'order_number', 'text', true], ['order_number', 'order_number_2', 'text', true],
      ['amount', 'amount', 'number', true], ['note', 'note', 'text', false], ['updated_at', 'source_updated_at', 'datetime', true],
    ]);
    expect(p.leftOut).toEqual([{ name: 'customer', problem: 'object' }]);
    expect(p.examples).toMatchObject({ id: '1', order_number_2: 'x', note: '' });
  });

  it('reads everything each time, keyed by the likeliest field the test found unique', () => {
    expect(p).toMatchObject({ keyColumn: 'id', full: true, changeColumn: null, changes: [{ field: 'updated_at', testFrom: '2026-12-01T00:00:00.000Z' }] });
    expect(keyChoices(p, report()).map((f) => f.column)).toEqual(['id', 'order_number']);
    expect(proposeService(report({ keys: [] })).keyColumn).toBeNull();
    // A key of more digits than a sync copies exactly is refused at the first run.
    const long = report({ keys: ['amount', 'id'], sample: [{ id: 1, amount: 1234567890123456 }] });
    expect(keyChoices(proposeService(long), long).map((f) => f.column)).toEqual(['id']);
    expect(proposeService(long).keyColumn).toBe('id');
    // No time to test from, no choice to read by it.
    expect(proposeService(report({ changeTimes: [{ field: 'updated_at' }] })).changes).toEqual([]);
  });

  it('names the object after what is read', () => {
    const read = readOf(readActions(rest())[0]);
    expect(subjectOf(rest(), { ...read, path: '/v2/salesOrders/12?x=1' })).toBe('salesOrders');
    expect(serviceName('salesOrders')).toBe('sales_orders');
    expect(subjectOf(rest(), { ...read, path: '/12' })).toBe('orders_api');
    expect(subjectOf(openapi(), readOf(readActions(openapi())[0]))).toBe('shopOrders');
    expect(addressOf(openapi(), readOf(readActions(openapi())[0]))).toBe('List orders');
    expect(changeParamOf(readActions(openapi())[0])).toBe('updated_since');
    expect(changeParamOf(readActions(rest())[0])).toBe('');
  });
});

describe('the items', () => {
  const p = proposeService(report());
  const choices = (over: Partial<ConnectorChoices> = {}): ConnectorChoices => ({
    service: rest(), read: { ...readOf(readActions(rest())[0]), path: '/orders', params: [{ name: 'per_page', value: '100' }] },
    recordsPath: 'body.results', paging: { style: 'page', param: 'page', nextPath: 'body.has_more' },
    fields: p.fields, keyColumn: 'id', deletedColumn: null, deleted: 'keep', label: 'Orders', name: 'crm_orders',
    cadence: 'hour', timezone: 'UTC', sharingModel: 'public_read', ...over,
  });

  it('are the synced object, its mapping and its job, each accepted as it is', () => {
    const [object, mapping, job, ...more] = connectorItems(choices());
    expect(more).toEqual([]);
    expect(ObjectSchema.safeParse(object.item).error).toBeUndefined();
    expect(MappingSchema.safeParse(mapping.item).error).toBeUndefined();
    expect(JobSchema.safeParse(job.item).error).toBeUndefined();
    expect(object.item).toMatchObject({ name: 'crm_orders', managedBy: 'synced', fields: { source_id: { type: 'number', precision: 15, scale: 0 } } });
    // Whole in the page tested, a fraction in the next: it is not declared whole.
    expect((object.item.fields as Record<string, unknown>).amount).toEqual({ type: 'number', label: 'Amount' });
    expect(Object.keys(object.item.fields as object)).not.toContain('note');
    expect(mapping.item).toMatchObject({
      targetObject: 'crm_orders', mode: 'upsert', upsertKey: ['source_id'],
      connectorSource: {
        connector: 'orders_api', action: 'request', input: { method: 'GET', path: '/orders', query: { per_page: '100' } },
        recordsPath: 'body.results', paging: { style: 'page', param: 'page', nextPath: 'body.has_more' }, deletePolicy: 'ignore',
      },
    });
    expect(mapping.item.fieldMapping).toContainEqual({ source: 'orderNumber', target: 'order_number' });
    expect(job.item).toMatchObject({ name: 'crm_orders_sync_job', pull: { mapping: 'crm_orders_sync' } });
  });

  it('an openapi operation is called with its own input, and no method', () => {
    const service = openapi();
    const read = { ...readOf(readActions(service)[0]), inAddress: { shop: '7' }, params: [{ name: 'region', value: 'eu' }] };
    const [, mapping] = connectorItems(choices({ service, read }));
    expect(mapping.item.connectorSource).toMatchObject({ action: 'listShopOrders', input: { path: { shop: '7' }, query: { region: 'eu' } } });
    expect(JSON.stringify(mapping.item)).not.toContain('method');
  });

  it('deleted records are marked by the service\'s own flag, and on a full read by their absence too', () => {
    const source = (over: Partial<ConnectorChoices>) => {
      const { item } = connectorItems(choices(over))[1];
      expect(MappingSchema.safeParse(item).error).toBeUndefined();
      return item.connectorSource as Record<string, unknown>;
    };
    const changed = { column: 'updated_at', param: 'since' };
    expect(source({ deleted: 'mark' })).toMatchObject({ deletePolicy: 'mark' });
    expect(source({ deleted: 'mark' }).deletedField).toBeUndefined();
    expect(source({ deleted: 'mark', changed })).toMatchObject({ deletePolicy: 'ignore', watermark: { field: 'updated_at', param: 'since' } });
    const fields = proposeService(report({ fields: [...report().fields, { name: 'isDeleted', type: 'boolean', filled: 2 }] })).fields;
    expect(source({ deleted: 'mark', changed, fields, deletedColumn: 'is_deleted' })).toMatchObject({ deletePolicy: 'mark', deletedField: 'isDeleted' });
    // A service that flags a deleted record keeps sending it, so it is never absent.
    expect(source({ deleted: 'mark', fields, deletedColumn: 'is_deleted' })).toMatchObject({ deletePolicy: 'mark', deletedField: 'isDeleted' });
    expect(source({ deleted: 'keep', fields, deletedColumn: 'is_deleted' }).deletedField).toBeUndefined();
  });

  it('a deletion time no live record fills is the flag, though its type is not known', () => {
    const withTime = proposeService(report({ fields: [...report().fields, { name: 'deleted_at', type: 'unknown', filled: 0 }] }));
    expect(withTime.deletedColumn).toBe('deleted_at');
    const [object, mapping] = connectorItems(choices({ deleted: 'mark', fields: withTime.fields, deletedColumn: withTime.deletedColumn }));
    expect(mapping.item.connectorSource).toMatchObject({ deletePolicy: 'mark', deletedField: 'deleted_at' });
    expect(Object.keys(object.item.fields as object)).not.toContain('deleted_at');
    // A text that is filled may say '0' or 'N' of a live record.
    expect(proposeService(report({ fields: [...report().fields, { name: 'deleted_at', type: 'text', filled: 1 }] })).deletedColumn).toBeNull();
  });

  it('a change field the person left out is kept, because the sync goes by it', () => {
    const fields = p.fields.map((f) => ({ ...f, include: false }));
    const [object] = connectorItems(choices({ fields, changed: { column: 'updated_at', param: 'since' } }));
    expect(Object.keys(object.item.fields as object)).toEqual(['source_id', 'source_updated_at']);
  });

  it('a refused source goes back to the step that chose it', () => {
    expect(stepOfRefusal('mapping', 'connectorSource.paging.param')).toBe(0);
    expect(stepOfRefusal('mapping', 'connectorSource.watermark.param')).toBe(1);
    expect(stepOfRefusal('mapping', 'connectorSource.deletePolicy')).toBe(2);
  });
});
