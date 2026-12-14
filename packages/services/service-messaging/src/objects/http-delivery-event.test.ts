// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#39526] `sys_http_delivery.event`: the delivery's event as a select, so
 * Setup shows a translated name beside the raw `label` the receiving system
 * matches on.
 *
 * Pinned here: the select's options are exactly the spec's data-event
 * vocabulary; the outbox derives the column from `label` at insert, through
 * the real engine and SQL driver (a webhook label lands as the event, a flow
 * label and an absent label land null, and the insert never fails on a label
 * outside the options); the list views show the column beside `label`, never
 * instead of it; and `label` is written unchanged.
 */

import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { ObjectQL } from '@objectstack/objectql';
import { SqlDriver } from '@objectstack/driver-sql';
import { BulkDataEventType, DataEventType } from '@objectstack/spec/api';
import { HttpDelivery, SYS_HTTP_DELIVERY } from './http-delivery.object.js';
import { installDefaultOrganization } from '../default-organization.testkit.js';
import { SqlHttpOutbox } from '../sql-http-outbox.js';
import { HTTP_DELIVERY_EVENT_VALUES, httpDeliveryEventOf } from '../http-outbox.js';

const SYS = { context: { isSystem: true } } as any;

const fields = HttpDelivery.fields as Record<string, any>;
const optionValues = (): string[] => (fields.event.options as Array<{ value: string }>).map((o) => o.value);

describe('[#39526] sys_http_delivery.event — the select and its vocabulary', () => {
  it('is an optional, read-only, single select (the outbox is its only writer)', () => {
    expect(fields.event.type).toBe('select');
    expect(fields.event.required).toBe(false);
    expect(fields.event.readonly).toBe(true);
    expect(fields.event.multiple ?? false).toBe(false);
  });

  it('offers exactly the spec data-event vocabulary, per-record and bulk, plus the test send', () => {
    // [#40711] `webhook.test`: a test delivery sent from the webhook's record in Setup.
    const spec = [...DataEventType.options, ...BulkDataEventType.options, 'webhook.test'];
    expect([...optionValues()].sort()).toEqual([...spec].sort());
    expect([...HTTP_DELIVERY_EVENT_VALUES].sort()).toEqual([...spec].sort());
  });

  it('labels every option in admin words, never the stored value', () => {
    for (const option of fields.event.options as Array<{ value: string; label: string }>) {
      expect(option.label.length).toBeGreaterThan(0);
      expect(option.label).not.toBe(option.value);
      expect(option.label).not.toMatch(/^data\./);
    }
  });

  it('shows the event BESIDE the raw label in the recent and failures views', () => {
    for (const view of ['recent', 'failures'] as const) {
      const columns = (HttpDelivery.listViews as Record<string, any>)[view].columns as string[];
      const at = columns.indexOf('event');
      expect(at, view).toBeGreaterThanOrEqual(0);
      expect(columns[at + 1], view).toBe('label');
    }
  });

  it('names the event on the phone card too, whose title carries the raw label', () => {
    expect(HttpDelivery.highlightFields).toContain('event');
  });
});

describe('[#39526] httpDeliveryEventOf — the derivation the outbox writes', () => {
  it.each([
    ['data.record.created', 'data.record.created'],
    ['data.record.updated', 'data.record.updated'],
    ['data.record.deleted', 'data.record.deleted'],
    ['data.records.updated', 'data.records.updated'],
    ['data.records.deleted', 'data.records.deleted'],
    ['webhook.test', 'webhook.test'],
  ])('a webhook label %s is its own event', (label, event) => {
    expect(httpDeliveryEventOf(label)).toBe(event);
  });

  it.each([
    ['flow:http_1'],
    ['order.created'],
    ['DATA.RECORD.CREATED'],
    [''],
  ])('a label outside the vocabulary (%j) is no event', (label) => {
    expect(httpDeliveryEventOf(label)).toBeNull();
  });

  it('no label is no event', () => {
    expect(httpDeliveryEventOf(undefined)).toBeNull();
    expect(httpDeliveryEventOf(null)).toBeNull();
  });
});

describe('[#39526] SqlHttpOutbox writes the event through the real engine', () => {
  let engine: ObjectQL;
  let driver: SqlDriver;
  let outbox: SqlHttpOutbox;

  beforeAll(async () => {
    engine = new ObjectQL();
    driver = new SqlDriver({
      client: 'better-sqlite3',
      connection: { filename: ':memory:' },
      useNullAsDefault: true,
    });
    engine.registerDriver(driver, true);
    await engine.init();
    engine.registry.registerObject(HttpDelivery as any, 'com.objectstack.test.39526');
    await engine.syncSchemas();
    await installDefaultOrganization(engine);
    outbox = new SqlHttpOutbox(engine as any, { partitionCount: 4 });
  });

  afterAll(async () => {
    try { await engine?.destroy(); } catch { /* noop */ }
  });

  async function storedRow(id: string): Promise<Record<string, unknown>> {
    const row = await engine.findOne(SYS_HTTP_DELIVERY, { where: { id } }, SYS);
    expect(row).not.toBeNull();
    return row as Record<string, unknown>;
  }

  const base = { refId: 'ref_1', url: 'https://hooks.example.com/in', payload: { ok: true } };

  it('stores the column', async () => {
    const columns = Object.keys(await driver.getKnex()(SYS_HTTP_DELIVERY).columnInfo());
    expect(columns).toContain('event');
  });

  it('a webhook delivery stores its event, and its label unchanged', async () => {
    const id = await outbox.enqueue({ ...base, source: 'webhook', dedupKey: 'wh:1', label: 'data.record.created' });
    const row = await storedRow(id);
    expect(row.event).toBe('data.record.created');
    expect(row.label).toBe('data.record.created');
  });

  it('a bulk webhook delivery stores its bulk event', async () => {
    const id = await outbox.enqueue({ ...base, source: 'webhook', dedupKey: 'wh:2', label: 'data.records.deleted' });
    expect((await storedRow(id)).event).toBe('data.records.deleted');
  });

  it('a flow delivery stores no event, and its label unchanged', async () => {
    const id = await outbox.enqueue({ ...base, source: 'flow', dedupKey: 'fl:1', label: 'flow:http_1' });
    const row = await storedRow(id);
    expect(row.event ?? null).toBeNull();
    expect(row.label).toBe('flow:http_1');
  });

  it('a delivery with no label stores no event', async () => {
    const id = await outbox.enqueue({ ...base, source: 'flow', dedupKey: 'fl:2' });
    expect((await storedRow(id)).event ?? null).toBeNull();
  });

  it('a parked (undeliverable) webhook row stores its event too', async () => {
    const id = await outbox.recordUndeliverable({
      ...base, source: 'webhook', dedupKey: 'wh:3', label: 'data.record.updated', reason: 'secret gone',
    });
    const row = await storedRow(id);
    expect(row.status).toBe('dead');
    expect(row.event).toBe('data.record.updated');
  });
});
