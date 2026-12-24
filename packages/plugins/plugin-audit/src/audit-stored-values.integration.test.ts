// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#44439] An audit entry records the stored values, whatever an app's hook
 * puts into the answer.
 *
 * On a real kernel, engine, SQLite driver and `AuditPlugin`. The app's hooks
 * are bound by a plugin that starts before `kernel:ready`, where the audit
 * writers register, so a hook of the default priority runs ahead of them, as an
 * installed app's does. Each case runs for a hook at the default priority, at a
 * very low one (first) and at a very high one (last): the order of hooks is not
 * what holds the rule.
 *
 * The engine is `@objectstack/objectql`'s main entry and the writers read the
 * stored row through its `core` entry, two bundles and so two copies of the
 * module, as in a deployment.
 */

import { describe, it, expect, beforeAll, afterAll, beforeEach } from 'vitest';
import { ObjectKernel, type PluginContext } from '@objectstack/core';
import { ObjectQL, ObjectQLPlugin } from '@objectstack/objectql';
import { SqliteWasmDriver } from '@objectstack/driver-sqlite-wasm';
import { SysApiKey } from '@objectstack/platform-objects/identity';
import { SysSecret } from '@objectstack/platform-objects/system';

import { AuditPlugin } from './audit-plugin.js';
import { installAuditWriters } from './audit-writers.js';
import { singlePostureTenancy } from './__tests__/single-posture-tenancy.js';
import { PLATFORM_TARGET_STAND_INS } from './__tests__/system-stand-ins.js';
import { installDefaultOrganization } from './default-organization.testkit.js';

type Row = Record<string, any>;
type Hook = (ctx: any) => void;

const ITEM = 'asv_item';
const LEDGER = 'sys_audit_log';
const COMMENT = 'sys_comment';
const API_KEY = 'sys_api_key';
const HARNESS_PACKAGE = 'com.objectstack.audit.test.stored-values';
const SYS = { isSystem: true } as const;
const USER = { userId: 'u_1', tenantId: 'org_default', positions: ['org_member'] };
const ORG = 'org_default';

const PRIORITIES = [
  ['the default priority', 100],
  ['a very low priority', -1_000_000],
  ['a very high priority', 1_000_000],
] as const;
const EVENTS = [
  'beforeUpdate', 'beforeDelete', 'afterInsert', 'afterUpdate', 'afterDelete', 'afterFind',
] as const;

const itemObject = {
  name: ITEM,
  label: 'Stored Values Item',
  fields: {
    name: { name: 'name', label: 'Name', type: 'text' as const },
    note: { name: 'note', label: 'Note', type: 'textarea' as const },
    done: { name: 'done', label: 'Done', type: 'boolean' as const },
    due: { name: 'due', label: 'Due', type: 'datetime' as const },
    day: { name: 'day', label: 'Day', type: 'date' as const },
    at: { name: 'at', label: 'At', type: 'time' as const },
    shape: { name: 'shape', label: 'Shape', type: 'json' as const },
    preset: { name: 'preset', label: 'Preset', type: 'json' as const, defaultValue: { a: { b: 1 } } },
    token: { name: 'token', label: 'Token', type: 'secret' as const },
    hidden: { name: 'hidden', label: 'Hidden', type: 'text' as const, internal: true },
    title: { name: 'title', label: 'Title', type: 'formula' as const, returnType: 'text', expression: 'record.name' },
  },
};

/** A reversible stand-in cipher: what the ledger masks is the subject, not the cipher. */
let sealed = 0;
const crypto = {
  async encrypt(plain: string) {
    return { id: `h_${plain}_${++sealed}`, kmsKeyId: 'k', alg: 'test', version: 1, ciphertext: `c_${plain}` };
  },
  async decrypt(handle: Row) { return String(handle.ciphertext).slice(2); },
  async rotateKey(handle: Row) { return handle; },
  digest(plain: string) { return plain; },
};

/**
 * SQLite, and with `sharing` on, one object for equal nested values of one
 * answer, as a driver gives that answers the payload's own objects
 * (`driver-memory`, `driver-mongodb`) or reads its own stored ones back
 * (`driver-memory`). What is on disk stays apart from it, so it is the measure.
 */
class SharingDriver extends SqliteWasmDriver {
  sharing = false;
  private share<T>(rows: T): T {
    if (!this.sharing || !Array.isArray(rows)) return rows;
    const one = new Map<string, unknown>();
    for (const row of rows as Row[]) {
      for (const [key, value] of Object.entries(row)) {
        if (typeof value !== 'object' || value === null) continue;
        const text = JSON.stringify(value);
        if (!one.has(text)) one.set(text, value);
        row[key] = one.get(text);
      }
    }
    return rows;
  }
  override async find(...args: Parameters<SqliteWasmDriver['find']>) { return this.share(await super.find(...args)); }
  override async bulkCreate(...args: Parameters<SqliteWasmDriver['bulkCreate']>) { return this.share(await super.bulkCreate(...args)); }
}

describe('[#44439] an audit entry records the stored values, whatever an app hook puts into the answer', () => {
  let kernel: ObjectKernel;
  let engine: ObjectQL;
  let driver: SharingDriver;
  const audit = new AuditPlugin({ readAudit: { objects: [ITEM] } });
  /** What the app's hook at each `(event, priority)` does now; nothing by default. */
  const hooks = new Map<string, Hook>();
  const appHook = (event: (typeof EVENTS)[number], priority: number, hook: Hook): void => {
    hooks.set(`${event}:${priority}`, hook);
  };

  beforeAll(async () => {
    kernel = new ObjectKernel({ logger: { level: 'silent' } });
    await kernel.use(new ObjectQLPlugin());
    await kernel.use(singlePostureTenancy());
    await kernel.use({
      name: 'test.app-hooks',
      version: '0.0.0',
      init: async () => {},
      start: async (ctx: PluginContext) => {
        const ql = ctx.getService<ObjectQL>('objectql');
        for (const event of EVENTS) {
          for (const [, priority] of PRIORITIES) {
            ql.registerHook(event, (c: any) => hooks.get(`${event}:${priority}`)?.(c), {
              object: [ITEM, COMMENT, API_KEY], priority, packageId: 'app.stored-values',
            });
          }
        }
      },
    });
    await kernel.use(audit);
    await kernel.bootstrap();

    engine = kernel.getService<ObjectQL>('objectql');
    driver = new SharingDriver({ filename: ':memory:' });
    await driver.connect();
    engine.registerDriver(driver, true);
    engine.setCryptoProvider(crypto as any);
    engine.registry.registerObject(itemObject as any, HARNESS_PACKAGE);
    engine.registry.registerObject(SysApiKey as any, HARNESS_PACKAGE);
    engine.registry.registerObject(SysSecret as any, HARNESS_PACKAGE);
    for (const def of PLATFORM_TARGET_STAND_INS) engine.registry.registerObject(def as any, HARNESS_PACKAGE);
    await engine.syncSchemas();
    await installDefaultOrganization(engine);
  }, 120_000);

  afterAll(async () => {
    if (kernel) {
      await Promise.race([kernel.shutdown(), new Promise<void>((r) => setTimeout(r, 10_000))]);
    }
  }, 30_000);

  beforeEach(() => { hooks.clear(); driver.sharing = false; });

  const shape = () => ({ a: { b: 1 } });
  const seed = async (extra: Row = {}): Promise<string> =>
    String((await engine.insert(ITEM, { name: 'old', note: 'kept', shape: shape(), ...extra }, { context: SYS })).id);
  /** The row on disk, read past the engine. */
  const stored = async (id: string): Promise<Row> =>
    (await driver.findOne(ITEM, { where: { id }, limit: 1 })) as Row;
  const entries = async (action: string, id: string, object = ITEM): Promise<Row[]> =>
    ((await engine.find(LEDGER, { where: { object_name: object, action, record_id: id }, context: SYS })) as Row[]).map(
      (row) => ({
        ...row,
        old: row.old_value ? JSON.parse(row.old_value) : null,
        new: row.new_value ? JSON.parse(row.new_value) : null,
      }),
    );
  const theEntry = async (action: string, id: string): Promise<Row> => {
    const found = await entries(action, id);
    expect(found, `one ${action} entry for the record`).toHaveLength(1);
    return found[0]!;
  };
  /** Every recorded value of a full snapshot is the stored one. */
  const expectSnapshotOf = (snapshot: Row, row: Row): void => {
    expect(Object.keys(snapshot).length).toBeGreaterThan(5);
    for (const [key, value] of Object.entries(snapshot)) {
      expect({ [key]: value }).toEqual({ [key]: JSON.parse(JSON.stringify(row[key] ?? null)) });
    }
  };

  /** What an app's `after*` hook may make of the answer. */
  const ANSWERS: ReadonlyArray<readonly [string, Hook]> = [
    ['other values', (c) => { c.result = { ...c.result, name: 'ANSWER', note: 'ANSWER' }; }],
    ['an answer without an `id`', (c) => { c.result = { name: 'ANSWER' }; }],
    ['an answer with another `id`', (c) => { c.result = { ...c.result, id: 'another', organization_id: 'org_other' }; }],
    ['`null`', (c) => { c.result = null; }],
    ['the answer edited in place', (c) => { c.result.name = 'ANSWER'; delete c.result.id; }],
    ['a nested value edited in place', (c) => { c.result.shape.a.b = 'ANSWER'; }],
    ['the answer and the pre-image exchanged', (c) => { const { result } = c; c.result = c.previous ?? {}; c.previous = result; }],
  ];

  /** What an app's hook may do to the pre-image it is handed. */
  const PRE_IMAGES: ReadonlyArray<readonly [string, Hook]> = [
    ['edited in place', (c) => { c.previous.name = 'EDITED'; c.previous.note = 'EDITED'; delete c.previous.id; }],
    ['a nested value of it edited in place', (c) => { c.previous.shape.a.b = 'EDITED'; }],
    ['replaced', (c) => { c.previous = { id: 'another', name: 'EDITED', organization_id: 'org_other' }; }],
  ];

  describe.each(PRIORITIES)('an app hook at %s', (_label, priority) => {
    describe.each(ANSWERS)('answers %s', (_answer, hook) => {
      it('create: the entry names the record and records what is stored', async () => {
        let id = '';
        appHook('afterInsert', priority, (c) => { id = String(c.result.id); hook(c); });
        await engine.insert(ITEM, { name: 'new', note: 'n', shape: shape() }, { context: SYS });
        const entry = await theEntry('create', id);
        expectSnapshotOf(entry.new, await stored(id));
        expect(entry.old).toBeNull();
        expect(entry.tenant_id).toBe(ORG);
      });

      it('batch create: each entry records its own stored row', async () => {
        const ids: string[] = [];
        appHook('afterInsert', priority, (c) => { ids.push(String(c.result.id)); hook(c); });
        const shared = shape();
        await engine.insert(ITEM, [{ name: 'r1', shape: shared }, { name: 'r2', shape: shared }], { context: SYS });
        expect(ids).toHaveLength(2);
        for (const id of ids) expectSnapshotOf((await theEntry('create', id)).new, await stored(id));
      });

      it('update: the entry records the stored old and new value', async () => {
        const id = await seed();
        appHook('afterUpdate', priority, hook);
        await engine.update(ITEM, { name: 'new', shape: { a: { b: 2 } } }, { where: { id }, context: SYS });
        const entry = await theEntry('update', id);
        expect(entry.old).toEqual({ name: 'old', shape: { a: { b: 1 } } });
        expect(entry.new).toEqual({ name: 'new', shape: { a: { b: 2 } } });
        expect(entry.tenant_id).toBe(ORG);
      });

      it('bulk update: each entry records its own stored old and new value', async () => {
        const ids = [await seed(), await seed({ name: 'old 2' })];
        appHook('afterUpdate', priority, hook);
        await engine.update(ITEM, { note: 'new', shape: { a: { b: 2 } } }, {
          where: { id: { $in: ids } }, multi: true, context: SYS,
        });
        for (const id of ids) {
          const entry = await theEntry('update', id);
          expect(entry.old).toEqual({ note: 'kept', shape: { a: { b: 1 } } });
          expect(entry.new).toEqual({ note: 'new', shape: { a: { b: 2 } } });
        }
      });
    });

    describe.each(PRE_IMAGES)('finds the pre-image %s', (_edit, hook) => {
      it.each(['beforeUpdate', 'afterUpdate'] as const)('update (%s): the old value is the stored one', async (event) => {
        const id = await seed();
        appHook(event, priority, hook);
        await engine.update(ITEM, { name: 'new' }, { where: { id }, context: SYS });
        const entry = await theEntry('update', id);
        expect(entry.old).toEqual({ name: 'old' });
        expect(entry.new).toEqual({ name: 'new' });
      });

      it.each(['beforeUpdate', 'afterUpdate'] as const)('bulk update (%s): the old values are the stored ones', async (event) => {
        const ids = [await seed(), await seed()];
        appHook(event, priority, hook);
        await engine.update(ITEM, { name: 'new', shape: { a: { b: 2 } } }, {
          where: { id: { $in: ids } }, multi: true, context: SYS,
        });
        for (const id of ids) {
          const entry = await theEntry('update', id);
          expect(entry.old).toEqual({ name: 'old', shape: { a: { b: 1 } } });
          expect(entry.new).toEqual({ name: 'new', shape: { a: { b: 2 } } });
        }
      });

      it.each(['beforeDelete', 'afterDelete'] as const)('delete (%s): the entry records the deleted row', async (event) => {
        const id = await seed();
        const row = await stored(id);
        appHook(event, priority, hook);
        await engine.delete(ITEM, { where: { id }, context: SYS });
        const entry = await theEntry('delete', id);
        expectSnapshotOf(entry.old, row);
        expect(entry.new).toBeNull();
        expect(entry.tenant_id).toBe(ORG);
      });

      it.each(['beforeDelete', 'afterDelete'] as const)('bulk delete (%s): each entry records its deleted row', async (event) => {
        const ids = [await seed(), await seed()];
        const rows = [await stored(ids[0]!), await stored(ids[1]!)];
        appHook(event, priority, hook);
        await engine.delete(ITEM, { where: { id: { $in: ids } }, multi: true, context: SYS });
        for (const [i, id] of ids.entries()) expectSnapshotOf((await theEntry('delete', id)).old, rows[i]!);
      });
    });

    describe('rows of one write that share a nested object', () => {
      const seedTwo = async (): Promise<string[]> => {
        const ids = [await seed(), await seed()];
        driver.sharing = true;
        return ids;
      };

      it('batch create: the first row\'s hook does not change the entry of the second', async () => {
        const ids: string[] = [];
        driver.sharing = true;
        appHook('afterInsert', priority, (c) => {
          ids.push(String(c.result.id));
          c.result.shape.a.b = 'ANSWER';
          c.result.preset.a.b = 'ANSWER';
        });
        await engine.insert(ITEM, [{ name: 'r1', shape: shape() }, { name: 'r2', shape: shape() }], { context: SYS });
        expect(ids).toHaveLength(2);
        for (const id of ids) {
          const { new: snapshot } = await theEntry('create', id);
          expectSnapshotOf(snapshot, await stored(id));
          expect(snapshot).toMatchObject({ shape: { a: { b: 1 } }, preset: { a: { b: 1 } } });
        }
      });

      it.each(['beforeUpdate', 'afterUpdate'] as const)('bulk update (%s): each old value is the stored one', async (event) => {
        const ids = await seedTwo();
        appHook(event, priority, (c) => { c.previous.shape.a.b = 'EDITED'; });
        await engine.update(ITEM, { shape: { a: { b: 2 } } }, { where: { id: { $in: ids } }, multi: true, context: SYS });
        for (const id of ids) {
          const entry = await theEntry('update', id);
          expect(entry.old).toEqual({ shape: { a: { b: 1 } } });
          expect(entry.new).toEqual({ shape: { a: { b: 2 } } });
        }
      });

      it.each(['beforeDelete', 'afterDelete'] as const)('bulk delete (%s): each entry records its deleted row', async (event) => {
        const ids = await seedTwo();
        const rows = [await stored(ids[0]!), await stored(ids[1]!)];
        appHook(event, priority, (c) => { c.previous.shape.a.b = 'EDITED'; });
        await engine.delete(ITEM, { where: { id: { $in: ids } }, multi: true, context: SYS });
        for (const [i, id] of ids.entries()) expectSnapshotOf((await theEntry('delete', id)).old, rows[i]!);
      });
    });

    it('an answer that differs does not make a write that changed nothing an entry', async () => {
      const id = await seed();
      appHook('afterUpdate', priority, (c) => { c.result = { ...c.result, name: 'ANSWER' }; });
      await engine.update(ITEM, { name: 'old' }, { where: { id }, context: SYS });
      expect(await entries('update', id)).toHaveLength(0);
    });

    it('an answer equal to the old row does not hide a change that was stored', async () => {
      const id = await seed();
      appHook('afterUpdate', priority, (c) => { Object.assign(c.result, c.previous); });
      await engine.update(ITEM, { name: 'new' }, { where: { id }, context: SYS });
      expect((await theEntry('update', id)).new).toEqual({ name: 'new' });
    });

    it('a secret and an internal field are as protected as without the hook', async () => {
      const id = await seed({ token: 's3cret-1', hidden: 'internal-1' });
      appHook('afterUpdate', priority, (c) => { c.result = { ...c.result, token: 'IN CLEAR', hidden: 'IN CLEAR' }; });
      await engine.update(ITEM, { token: 's3cret-2', hidden: 'internal-2', name: 'new' }, { where: { id }, context: SYS });
      const entry = await theEntry('update', id);
      expect(Object.keys(entry.new).sort()).toEqual(['name', 'token']);
      expect(entry.new.token).toBe(entry.old.token);
      expect(`${entry.old_value}${entry.new_value}`).not.toMatch(/s3cret|IN CLEAR|internal-|h_/);
    });

    it('a record view names the record that was read', async () => {
      const id = await seed();
      appHook('afterFind', priority, (c) => { if (!Array.isArray(c.result)) c.result = { ...c.result, id: 'another' }; });
      await engine.findOne(ITEM, { where: { id }, context: USER });
      hooks.clear();
      await (audit as any).readAuditWriter.flush();
      expect(await entries('read', id)).toHaveLength(1);
      expect(await entries('read', 'another')).toHaveLength(0);
    });

    it('a reply reopens its thread and is counted among its participants', async () => {
      const item = await seed();
      const thread = `${ITEM}:${item}`;
      const root = String((await engine.insert(COMMENT, { thread_id: thread, body: 'q', author_id: 'u_1' }, { context: SYS })).id);
      await engine.update(COMMENT, { is_resolved: true }, { where: { id: root }, context: SYS });
      appHook('afterInsert', priority, (c) => { c.result = { id: c.result.id }; });
      await engine.insert(COMMENT, { thread_id: thread, body: 'a', parent_id: root, author_id: 'u_2' }, { context: SYS });
      const after = (await engine.findOne(COMMENT, { where: { id: root }, context: SYS })) as Row;
      expect(after.is_resolved).toBe(false);
      expect(JSON.stringify(after.participants)).toContain('u_2');
    });

    it('a credential use names the credential and its owner', async () => {
      const id = `key_${priority}`;
      await engine.insert(API_KEY, { id, name: 'k', key: `hash_${priority}`, prefix: 'osk', user_id: 'u_owner' }, { context: SYS });
      appHook('afterUpdate', priority, (c) => { c.result = { id: 'another', user_id: 'u_other' }; });
      await engine.update(API_KEY, { id, last_used_at: '2026-12-24T00:00:00.000Z' }, { context: SYS });
      const uses = await entries('credential_use', id, API_KEY);
      expect(uses).toHaveLength(1);
      expect(uses[0]!.user_id).toBe('u_owner');
    });
  });

  it('a bulk update records a date, a datetime and a time as they are stored', async () => {
    const ids = [await seed(), await seed()];
    const write = { due: '2026-01-01T00:00:00+08:00', day: '2026-01-01T23:00:00Z', at: '09:05', done: true };
    await engine.update(ITEM, write, { where: { id: { $in: ids } }, multi: true, context: SYS });
    for (const id of ids) {
      const row = await stored(id);
      const entry = await theEntry('update', id);
      expect(entry.new).toEqual({ due: row.due, day: row.day, at: row.at, done: true });
      expect(entry.new).toEqual({ due: '2025-12-31T16:00:00.000Z', day: '2026-01-01', at: '09:05:00', done: true });
    }
    // The same instant in another spelling changed nothing, as on a by-id update.
    await engine.update(ITEM, { due: '2025-12-31T16:00:00Z' }, { where: { id: { $in: ids } }, multi: true, context: SYS });
    for (const id of ids) expect(await entries('update', id)).toHaveLength(1);
  });

  it('a mention notifies whom the stored comment names', async () => {
    const emitted: Row[] = [];
    const bare = new ObjectQL();
    const db = new SqliteWasmDriver({ filename: ':memory:' });
    await db.connect();
    bare.registerDriver(db, true);
    await bare.init();
    for (const name of [COMMENT, LEDGER, 'sys_activity']) {
      bare.registry.registerObject(engine.registry.getObject(name) as any, HARNESS_PACKAGE);
    }
    await bare.syncSchemas();
    await installDefaultOrganization(bare);
    bare.registerHook('afterInsert', (c: any) => { c.result.mentions = '["u_answer"]'; c.result.body = 'ANSWER'; }, { object: COMMENT });
    installAuditWriters(bare as any, HARNESS_PACKAGE, {
      getMessaging: () => ({ emit: async (input: any) => { emitted.push(input); return {} as any; } }),
      admitMentionRecipients: async ({ mentions }: any) => [...mentions],
    } as any);
    await bare.insert(COMMENT, { thread_id: 'x:1', body: 'hello', author_id: 'u_1', mentions: '["u_stored"]' }, { context: SYS });
    expect(emitted.flatMap((e) => e.audience)).toContain('u_stored');
    expect(emitted.flatMap((e) => e.audience)).not.toContain('u_answer');
    expect(emitted.every((e) => e.payload.body === 'hello')).toBe(true);
    await db.disconnect?.();
  });
});
