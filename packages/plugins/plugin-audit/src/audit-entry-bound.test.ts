// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * Every audited write leaves a `sys_audit_log` row, whatever its size
 * (`audit-entry-bound.ts`): an entry wider than the store's text column is
 * recorded in its bounded form.
 *
 * The rig is a real `ObjectQL` over the real SQLite driver with the real
 * `AuditPlugin`. SQLite's text has no end, so the store is given MySQL's, as
 * a trigger, and the driver answers `mysql` when it is asked for the ledger's
 * dialect.
 */

import { createHash } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { ObjectKernel, type PluginContext } from '@objectstack/core';
import { ObjectQL, ObjectQLPlugin } from '@objectstack/objectql';
import { SqliteWasmDriver } from '@objectstack/driver-sqlite-wasm';
import type { EngineQueryOptions } from '@objectstack/spec/data';

import { boundEntryText, LEDGER_ENTRY_COLUMNS, TRUNCATED_KEY } from './audit-entry-bound.js';
import { redactAuditLogRows } from './audit-log-field-redaction.js';
import { AuditPlugin } from './audit-plugin.js';
import { SysAuditLog } from './objects/sys-audit-log.object.js';
import { singlePostureTenancy } from './__tests__/single-posture-tenancy.js';
import { USER_STAND_IN } from './__tests__/system-stand-ins.js';
import { installDefaultOrganization } from './default-organization.testkit.js';

const LEDGER = 'sys_audit_log';
const DOC = 'aeb_doc';
const HARNESS_PACKAGE = 'com.objectstack.audit.test.audit-entry-bound';
const WIDENED = 'widened';
const MYSQL_TEXT_BYTES = 65_535;
const SYS: EngineQueryOptions['context'] = { isSystem: true } as EngineQueryOptions['context'];

type Row = Record<string, any>;

const bytesOf = (text: string) => Buffer.byteLength(text, 'utf8');
const markOf = (text: string) => ({
  [TRUNCATED_KEY]: { bytes: bytesOf(text), sha256: createHash('sha256').update(text, 'utf8').digest('hex') },
});

describe('the bounded form of an audit entry', () => {
  it('returns an entry that fits byte for byte, up to the last byte of the column', () => {
    const entry = '{ "a": 1, "b": "é" }';
    expect(boundEntryText(entry, bytesOf(entry))).toBe(entry);
    expect(boundEntryText(entry, bytesOf(entry) - 1)).not.toBe(entry);
  });

  it('cuts the largest member first, and leaves the others whole when that is enough', () => {
    const bounded = boundEntryText(JSON.stringify({ title: 'Q3', small: 'x'.repeat(300), body: 'y'.repeat(900) }), 700);
    expect(bytesOf(bounded)).toBeLessThanOrEqual(700);
    expect(JSON.parse(bounded)).toEqual({ title: 'Q3', small: 'x'.repeat(300), body: markOf('y'.repeat(900)) });
  });

  it('counts bytes, not characters, and marks a value that is not a string by its JSON text', () => {
    const list = Array.from({ length: 200 }, () => 'é');
    const bounded = boundEntryText(JSON.stringify({ text: 'é'.repeat(400), list }), 400);
    expect(bytesOf(bounded)).toBeLessThanOrEqual(400);
    expect(JSON.parse(bounded)).toEqual({ text: markOf('é'.repeat(400)), list: markOf(JSON.stringify(list)) });
  });

  it('keeps the members that fit, and says how many it left out, when there are too many even cut', () => {
    const entry = JSON.stringify(Object.fromEntries(Array.from({ length: 300 }, (_, i) => [`f_${i}`, 'é'.repeat(100)])));
    const bounded = boundEntryText(entry, 5_000);
    expect(bytesOf(bounded)).toBeLessThanOrEqual(5_000);
    const { [TRUNCATED_KEY]: rest, ...kept } = JSON.parse(bounded);
    expect(Object.keys(kept).length).toBeGreaterThan(0);
    expect(kept.f_0).toEqual(markOf('é'.repeat(100)));
    expect(rest).toEqual({ fields_omitted: 300 - Object.keys(kept).length, ...markOf(entry)[TRUNCATED_KEY] });
  });

  it('answers a non-object for an entry that is not a JSON object', () => {
    for (const entry of [JSON.stringify(['z'.repeat(500)]), 'z'.repeat(500)]) {
      expect(JSON.parse(boundEntryText(entry, 200))).toEqual([markOf(entry)]);
    }
  });

  it('covers every value column the ledger is sealed over that no declared width bounds', () => {
    const fields = SysAuditLog.fields as Record<string, { maxLength?: number }>;
    const unbounded = (SysAuditLog.lifecycle?.seal?.valueFields ?? []).filter((name) => fields[name]?.maxLength === undefined);
    expect([...LEDGER_ENTRY_COLUMNS].sort()).toEqual([...unbounded].sort());
  });
});

describe('a bounded entry is served as the entry it stands for', () => {
  const security = (fields: string[]) => ({
    getReadableFields: async () => fields,
    getQueryableFields: async () => fields,
  });
  const served = async (value: string, fields: string[]) => {
    const row: Row = { action: 'update', object_name: DOC, old_value: null, new_value: value };
    await redactAuditLogRows([row], security(fields), { userId: 'u1' });
    return row.new_value === undefined ? undefined : JSON.parse(row.new_value);
  };

  it('serves a cut field\'s mark to a reader served the field, and nothing of it to any other', async () => {
    const value = boundEntryText(JSON.stringify({ title: 'Q3', body: 'y'.repeat(900) }), 300);
    expect(await served(value, ['title', 'body'])).toEqual({ title: 'Q3', body: markOf('y'.repeat(900)) });
    expect(await served(value, ['title'])).toEqual({ title: 'Q3' });
  });

  it('serves no digest of the whole entry to a reader served part of it', async () => {
    const entry = JSON.stringify(Object.fromEntries(Array.from({ length: 300 }, (_, i) => [`f_${i}`, 'x'.repeat(200)])));
    expect(await served(boundEntryText(entry, 5_000), ['f_0'])).toEqual({ f_0: markOf('x'.repeat(200)) });
    expect(await served(boundEntryText(JSON.stringify(['x'.repeat(900)]), 300), ['f_0'])).toBeUndefined();
  });
});

describe('every audited write leaves its row, whatever its size', () => {
  let kernel: ObjectKernel;
  let engine: ObjectQL;
  let ledgerDialect: string;

  /** A before-insert hook on the ledger that widens the rows filed under `WIDENED`. */
  const widenWith = (on: ObjectQL, name: string) =>
    on.registerHook('beforeInsert', (ctx: any) => {
      const row = ctx.input.data;
      if (row.record_id === WIDENED) row.metadata = JSON.stringify({ ...JSON.parse(row.metadata), [name]: 'x'.repeat(70_000) });
    }, { object: LEDGER, packageId: HARNESS_PACKAGE, priority: 1_000 });

  beforeAll(async () => {
    kernel = new ObjectKernel({ logger: { level: 'silent' } });
    await kernel.use(new ObjectQLPlugin());
    await kernel.use(singlePostureTenancy());
    await kernel.use({
      name: HARNESS_PACKAGE, version: '1.0.0', init: async () => {},
      start: async (ctx: PluginContext) => widenWith(ctx.getService<ObjectQL>('objectql'), 'earlier'),
    });
    await kernel.use(new AuditPlugin());
    await kernel.bootstrap();
    engine = kernel.getService<ObjectQL>('objectql');
    const driver = new SqliteWasmDriver({ filename: ':memory:' });
    await driver.connect();
    engine.registerDriver(driver, true);
    const field = (name: string, type: string) => ({ name, label: name, type });
    engine.registry.registerObject({
      name: DOC,
      label: 'Doc',
      fields: { title: field('title', 'text'), body: field('body', 'textarea'), notes: field('notes', 'markdown') },
    } as any, HARNESS_PACKAGE);
    engine.registry.registerObject(USER_STAND_IN as any, HARNESS_PACKAGE);
    await engine.syncSchemas();
    await installDefaultOrganization(engine as any);

    const wider = LEDGER_ENTRY_COLUMNS.map((c) => `length(cast(NEW.${c} as blob)) > ${MYSQL_TEXT_BYTES}`).join(' OR ');
    await driver.execute(
      `CREATE TRIGGER ledger_text_end BEFORE INSERT ON ${LEDGER} WHEN ${wider} BEGIN SELECT RAISE(ABORT, 'column end'); END`,
    );
    const driverOf = engine.getDriverForObject.bind(engine);
    vi.spyOn(engine, 'getDriverForObject').mockImplementation((object: string) =>
      object === LEDGER ? (Object.create(driverOf(object)!, { dialectName: { get: () => ledgerDialect } }) as any) : driverOf(object));
  }, 120_000);

  afterAll(async () => {
    vi.restoreAllMocks();
    if (kernel) await Promise.race([kernel.shutdown(), new Promise<void>((r) => setTimeout(r, 10_000))]);
  }, 30_000);

  const ledger = (id: string) =>
    engine.find(LEDGER, { where: { object_name: DOC, record_id: id }, orderBy: [{ field: 'created_at', order: 'asc' }], context: SYS }) as Promise<Row[]>;

  it('control: the rig\'s column end is in force', async () => {
    ledgerDialect = 'none';
    await expect(engine.insert(LEDGER, { action: 'import', metadata: 'x'.repeat(MYSQL_TEXT_BYTES + 1) }, { context: SYS }))
      .rejects.toThrow();
  });

  it('records a create, an update and a delete each wider than the column', async () => {
    ledgerDialect = 'mysql';
    const body = (c: string) => c.repeat(45_000);
    const notes = (c: string) => c.repeat(30_000);
    const { id } = (await engine.insert(DOC, { title: 'T', body: body('a'), notes: notes('b') }, { context: SYS })) as Row;
    await engine.update(DOC, { body: body('c'), notes: notes('d') }, { where: { id }, context: SYS });
    await engine.delete(DOC, { where: { id }, context: SYS });

    const rows = await ledger(id);
    expect(rows.map((r) => r.action)).toEqual(['create', 'update', 'delete']);
    const [created, updated, deleted] = rows;
    expect(JSON.parse(created.new_value)).toMatchObject({ title: 'T', body: markOf(body('a')), notes: notes('b') });
    expect(JSON.parse(updated.old_value)).toEqual({ body: markOf(body('a')), notes: notes('b') });
    expect(JSON.parse(updated.new_value)).toEqual({ body: markOf(body('c')), notes: notes('d') });
    expect(JSON.parse(deleted.old_value)).toMatchObject({ title: 'T', body: markOf(body('c')), notes: notes('d') });
  });

  it('holds every other writer of the ledger to the same rule, one row or many', async () => {
    ledgerDialect = 'mysql';
    const row = (n: number) => ({
      action: 'import', object_name: DOC, record_id: 'other', metadata: JSON.stringify({ event: 'run', n, detail: 'x'.repeat(70_000) }),
    });
    await engine.insert(LEDGER, row(1), { context: SYS });
    await engine.insert(LEDGER, [row(2), row(3)], { context: SYS });
    const entries = (await ledger('other')).map((r) => JSON.parse(r.metadata)).sort((a, b) => a.n - b.n);
    expect(entries).toEqual([1, 2, 3].map((n) => ({ event: 'run', n, detail: markOf('x'.repeat(70_000)) })));
  });

  it('bounds the entry the other hooks on the ledger left, registered before it or after it', async () => {
    ledgerDialect = 'mysql';
    widenWith(engine, 'later');
    await engine.insert(LEDGER, { action: 'import', object_name: DOC, record_id: WIDENED, metadata: '{"event":"run"}' }, { context: SYS });
    const mark = markOf('x'.repeat(70_000));
    expect((await ledger(WIDENED)).map((r) => JSON.parse(r.metadata))).toEqual([{ event: 'run', earlier: mark, later: mark }]);
  });

  it('leaves an entry as written on a store whose text column has no such end', async () => {
    ledgerDialect = 'sqlite';
    await engine.getDriverForObject(DOC)!.execute!('DROP TRIGGER ledger_text_end');
    const metadata = JSON.stringify({ detail: 'x'.repeat(200_000) });
    await engine.insert(LEDGER, { action: 'import', object_name: DOC, record_id: 'whole', metadata }, { context: SYS });
    expect((await ledger('whole'))[0].metadata).toBe(metadata);
  });
});
