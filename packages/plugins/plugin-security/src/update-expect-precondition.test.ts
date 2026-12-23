// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [ADR-0142 D4] A by-id update's CALLER precondition — `expect` on `update`'s
 * option bag (`UpdatePreconditionOptions`, `@objectstack/spec/contracts`) —
 * measured over a real `ObjectQL` on the SQL driver, with the real
 * `SecurityPlugin` middleware in front of it.
 *
 * The use it exists for: a background agent run reads a record, calls a model
 * for a while, and writes its answer back into one field. An edit someone
 * made meanwhile must not be overwritten, and re-reading `updated_at` just
 * before the write leaves the window open. Here the write carries
 * `expect: { updated_at: <as read> }` and the comparison is the UPDATE's own
 * WHERE.
 *
 * What each pin holds:
 *  - a match writes as a by-id update does, hooks included;
 *  - a row that changed since the read writes nothing, runs no `after*` hook,
 *    and answers 409 `CONCURRENT_UPDATE` saying the record changed;
 *  - two writers holding the same read: exactly one lands;
 *  - a field the caller cannot read is refused 403 in `expect` as in `where`;
 *  - a credential column is refused for a non-system caller (ADR-0100);
 *  - misuse (predicate update, empty, undeclared field, a formula field,
 *    non-scalar, an instant column given no instant) is refused before
 *    anything runs.
 *
 * SQLite stores the millisecond the read presents; the PostgreSQL / MySQL
 * half of the `updated_at` compare (microsecond storage on PostgreSQL) is
 * pinned in driver-sql's `sql-driver-41708-instant-ms-range-compare.test.ts`.
 */

import { describe, it, expect, vi, afterEach } from 'vitest';
import { ObjectQL } from '@objectstack/objectql';
import { SqlDriver } from '@objectstack/driver-sql';
import { PermissionSetSchema } from '@objectstack/spec/security';

import { SecurityPlugin } from './security-plugin.js';
import { defaultPermissionSets } from './objects/default-permission-sets.js';
import { DEFAULT_ORGANIZATION_ID, installDefaultOrganization } from './default-organization.testkit.js';

const MEMBER_DEFAULT = defaultPermissionSets.find((p) => p.name === 'member_default')!;

const NOTE = 'qa_cas_note';
const ME = 'usr_cas_member';
const CALLER = { userId: ME, permissions: ['qa_cas_set'], posture: 'MEMBER' as const, tenantId: DEFAULT_ORGANIZATION_ID };
const SYSTEM = { isSystem: true, tenantId: DEFAULT_ORGANIZATION_ID };

interface Rig {
  engine: ObjectQL;
  read: (id: string) => Promise<Record<string, any>>;
  stored: (id: string) => Promise<Record<string, any>>;
  hooks: { before: string[]; after: string[] };
}

const teardowns: Array<() => Promise<void>> = [];
afterEach(async () => {
  for (const t of teardowns.splice(0)) await t();
});

/** The stamp moves at millisecond grain: let the clock tick before a write that must move it. */
const tick = () => new Promise((r) => setTimeout(r, 5));

async function boot(): Promise<Rig> {
  const engine = new ObjectQL();
  engine.registerDriver(
    new SqlDriver({ client: 'better-sqlite3', connection: { filename: ':memory:' }, useNullAsDefault: true }) as never,
    true,
  );
  await engine.init();
  engine.registerApp({
    id: 'com.objectstack.qa.update-expect-precondition',
    name: 'Update expect precondition',
    version: '1.0.0',
    type: 'plugin',
    scope: 'system',
    objects: [
      {
        name: NOTE,
        label: 'Note',
        sharingModel: 'public_read_write',
        fields: {
          id: { name: 'id', type: 'text', primaryKey: true },
          subject: { name: 'subject', type: 'text', label: 'Subject' },
          summary: { name: 'summary', type: 'textarea', label: 'Summary' },
          rating: { name: 'rating', type: 'number', label: 'Rating' },
          salary: { name: 'salary', type: 'number', label: 'Salary' },
          pin: { name: 'pin', type: 'password', label: 'PIN' },
          double_rating: { name: 'double_rating', type: 'formula', expression: 'rating * 2', label: 'Double rating' },
        },
      },
    ],
  } as never);
  await engine.syncSchemas();
  await installDefaultOrganization(engine as never);
  await engine.insert(NOTE, [
    { id: 'n1', subject: 'Printer', rating: 3, salary: 5000, pin: '1234' },
    { id: 'n2', subject: 'Scanner', rating: 1, salary: 7000 },
  ], { context: SYSTEM } as never);

  const set = PermissionSetSchema.parse({
    name: 'qa_cas_set',
    objects: { [NOTE]: { allowRead: true, allowCreate: true, allowEdit: true, allowDelete: true } },
    fields: { [`${NOTE}.salary`]: { readable: false, editable: false } },
  });
  const services: Record<string, unknown> = {
    manifest: { register: vi.fn() },
    objectql: engine,
    metadata: {
      get: async (type: string, name: string) =>
        (type === 'permission' ? [MEMBER_DEFAULT, set].find((s: any) => s?.name === name) : engine.getSchema(name)) ?? null,
      list: async () => [MEMBER_DEFAULT, set],
    },
  };
  const ctx = {
    logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() },
    registerService: vi.fn(),
    hook: () => undefined,
    getService: (name: string) => {
      if (!(name in services)) throw new Error(`service not registered: ${name}`);
      return services[name];
    },
  };
  const plugin = new SecurityPlugin({ fallbackPermissionSet: 'member_default' });
  await plugin.init(ctx as never);
  await plugin.start(ctx as never);

  const hooks = { before: [] as string[], after: [] as string[] };
  const packageId = 'com.objectstack.qa.update-expect-precondition';
  engine.registerHook('beforeUpdate', async (h: any) => { hooks.before.push(String(h.input?.id)); }, { object: NOTE, packageId });
  engine.registerHook('afterUpdate', async (h: any) => { hooks.after.push(String(h.input?.id)); }, { object: NOTE, packageId });

  teardowns.push(async () => { try { await engine.destroy(); } catch { /* noop */ } });
  return {
    engine,
    hooks,
    read: async (id) => (await engine.findOne(NOTE, { where: { id }, context: { ...CALLER } } as never)) as Record<string, any>,
    stored: async (id) => (await engine.findOne(NOTE, { where: { id }, context: SYSTEM } as never)) as Record<string, any>,
  };
}

describe('[ADR-0142 D4] by-id update `expect` — compare-and-set on the SQL driver', () => {
  it('a row unchanged since the read is written, and its hooks run as on any by-id update', async () => {
    const r = await boot();
    const asRead = await r.read('n1');
    expect(typeof asRead.updated_at).toBe('string');
    await tick();

    const written = await r.engine.update(NOTE, { id: 'n1', summary: 'Out of toner.' }, {
      context: { ...CALLER },
      expect: { updated_at: asRead.updated_at },
    });

    expect(written).toMatchObject({ id: 'n1', summary: 'Out of toner.' });
    expect((await r.stored('n1')).summary).toBe('Out of toner.');
    expect(r.hooks).toEqual({ before: ['n1'], after: ['n1'] });
  });

  it('a row edited since the read writes nothing, runs no after hook, and answers 409 CONCURRENT_UPDATE', async () => {
    const r = await boot();
    const asRead = await r.read('n1');
    await tick();
    // Someone else edits the record while the caller is working on it.
    await r.engine.update(NOTE, { id: 'n1', subject: 'Printer (edited by a person)' }, { context: SYSTEM } as never);
    r.hooks.before.length = 0;
    r.hooks.after.length = 0;

    await expect(r.engine.update(NOTE, { id: 'n1', summary: 'Stale answer' }, {
      context: { ...CALLER },
      expect: { updated_at: asRead.updated_at },
    })).rejects.toMatchObject({
      code: 'CONCURRENT_UPDATE',
      status: 409,
      name: 'ConcurrentUpdateError',
      message: expect.stringMatching(/^The record changed since it was read/),
    });

    const after = await r.stored('n1');
    expect(after.summary ?? null).toBeNull();
    expect(after.subject).toBe('Printer (edited by a person)');
    expect(r.hooks.after).toEqual([]);
  });

  it('compares any declared field, not only updated_at, and null means stored empty', async () => {
    const r = await boot();
    await expect(r.engine.update(NOTE, { id: 'n1', summary: 'x' }, { context: { ...CALLER }, expect: { subject: 'Not the subject' } }))
      .rejects.toMatchObject({ code: 'CONCURRENT_UPDATE' });
    await expect(r.engine.update(NOTE, { id: 'n1', summary: 'x' }, { context: { ...CALLER }, expect: { subject: 'Printer', rating: 3 } }))
      .resolves.toMatchObject({ id: 'n1', summary: 'x' });
    await expect(r.engine.update(NOTE, { id: 'n2', summary: 'first' }, { context: { ...CALLER }, expect: { summary: null } }))
      .resolves.toMatchObject({ id: 'n2', summary: 'first' });
    await expect(r.engine.update(NOTE, { id: 'n2', summary: 'second' }, { context: { ...CALLER }, expect: { summary: null } }))
      .rejects.toMatchObject({ code: 'CONCURRENT_UPDATE' });
    expect((await r.stored('n2')).summary).toBe('first');
  });

  it('two writers holding the same read: exactly one lands', async () => {
    const r = await boot();
    const asRead = await r.read('n1');
    await tick();
    const results = await Promise.allSettled([
      r.engine.update(NOTE, { id: 'n1', summary: 'from A' }, { context: { ...CALLER }, expect: { updated_at: asRead.updated_at } }),
      r.engine.update(NOTE, { id: 'n1', summary: 'from B' }, { context: { ...CALLER }, expect: { updated_at: asRead.updated_at } }),
    ]);
    const landed = results.filter((x) => x.status === 'fulfilled') as PromiseFulfilledResult<any>[];
    expect(landed).toHaveLength(1);
    expect(results.filter((x) => x.status === 'rejected').map((x: any) => x.reason.code)).toEqual(['CONCURRENT_UPDATE']);
    expect((await r.stored('n1')).summary).toBe(landed[0]!.value.summary);
  });

  it('a system caller compares the same way', async () => {
    const r = await boot();
    const asRead = await r.stored('n1');
    await tick();
    await r.engine.update(NOTE, { id: 'n1', rating: 4 }, { context: SYSTEM } as never);
    await expect(r.engine.update(NOTE, { id: 'n1', summary: 'stale' }, { context: SYSTEM, expect: { updated_at: asRead.updated_at } } as never))
      .rejects.toMatchObject({ code: 'CONCURRENT_UPDATE' });
  });
});

describe('[ADR-0142 D4] by-id update `expect` — judged like a read', () => {
  it('a field the caller cannot read is refused 403, so the 409 cannot answer what it holds', async () => {
    const r = await boot();
    for (const guess of [5000, 9999]) {
      await expect(r.engine.update(NOTE, { id: 'n1', summary: 'probe' }, { context: { ...CALLER }, expect: { salary: guess } }))
        .rejects.toMatchObject({ name: 'PermissionDeniedError' });
    }
    expect((await r.stored('n1')).summary ?? null).toBeNull();
    expect(r.hooks.after).toEqual([]);
  });

  it('a credential column is refused for a non-system caller, located at expect', async () => {
    const r = await boot();
    await expect(r.engine.update(NOTE, { id: 'n1', summary: 'probe' }, { context: { ...CALLER }, expect: { pin: '1234' } }))
      .rejects.toMatchObject({ code: 'INVALID_FIELD', status: 400, param: 'expect', message: expect.stringContaining("at 'expect'") });
    expect((await r.stored('n1')).summary ?? null).toBeNull();
  });
});

describe('[ADR-0142 D4] by-id update `expect` — misuse is refused before anything runs', () => {
  const cases: Array<[string, (e: ObjectQL) => Promise<unknown>, RegExp]> = [
    ['on a predicate update', (e) => e.update(NOTE, { summary: 'x' }, { context: { ...CALLER }, where: { subject: 'Printer' }, multi: true, expect: { rating: 3 } }), /by-id precondition/],
    ['empty', (e) => e.update(NOTE, { id: 'n1', summary: 'x' }, { context: { ...CALLER }, expect: {} }), /is empty/],
    ['naming an undeclared field', (e) => e.update(NOTE, { id: 'n1', summary: 'x' }, { context: { ...CALLER }, expect: { colour: 'red' } }), /'colour'.*does not declare/],
    ['with an operator value', (e) => e.update(NOTE, { id: 'n1', summary: 'x' }, { context: { ...CALLER }, expect: { rating: { $gt: 1 } } as never }), /equality only/],
    ['with an undefined value', (e) => e.update(NOTE, { id: 'n1', summary: 'x' }, { context: { ...CALLER }, expect: { rating: undefined } as never }), /equality only/],
    ['naming a formula field (no stored column)', (e) => e.update(NOTE, { id: 'n1', summary: 'x' }, { context: { ...CALLER }, expect: { double_rating: 6 } }), /'double_rating'.*no stored column/],
    ['with a value on updated_at that names no instant', (e) => e.update(NOTE, { id: 'n1', summary: 'x' }, { context: { ...CALLER }, expect: { updated_at: 'yesterday' } }), /compares an instant on 'updated_at'/],
    ['not a plain object', (e) => e.update(NOTE, { id: 'n1', summary: 'x' }, { context: { ...CALLER }, expect: [['rating', 3]] as never }), /plain object/],
  ];
  for (const [name, call, why] of cases) {
    it(name, async () => {
      const r = await boot();
      await expect(call(r.engine)).rejects.toThrow(why);
      expect(r.hooks).toEqual({ before: [], after: [] });
      expect((await r.stored('n1')).summary ?? null).toBeNull();
    });
  }
});

describe('[#42745] by-id delete `expect`: the same precondition on the verb that removes the row', () => {
  const del = (r: Rig, id: string, expect: unknown, context: object = { ...CALLER }) =>
    r.engine.delete(NOTE, { where: { id }, context, expect } as never);

  it('a row unchanged since the read is deleted', async () => {
    const r = await boot();
    const asRead = await r.read('n1');
    await expect(del(r, 'n1', { updated_at: asRead.updated_at })).resolves.toBe(true);
    expect(await r.stored('n1')).toBeNull();
  });

  it('a row edited since the read stays, no after hook runs, and the answer is 409 CONCURRENT_UPDATE', async () => {
    const r = await boot();
    const after = vi.fn();
    r.engine.registerHook('afterDelete', async () => { after(); }, { object: NOTE, packageId: 'com.objectstack.qa.update-expect-precondition' });
    const asRead = await r.read('n1');
    await tick();
    await r.engine.update(NOTE, { id: 'n1', subject: 'edited' }, { context: SYSTEM } as never);
    await expect(del(r, 'n1', { updated_at: asRead.updated_at })).rejects.toMatchObject({
      code: 'CONCURRENT_UPDATE', status: 409, message: expect.stringMatching(/^The record changed since it was read/),
    });
    expect((await r.stored('n1')).subject).toBe('edited');
    expect(after).not.toHaveBeenCalled();
  });

  it('an id that names no row is not found, never a conflict', async () => {
    const r = await boot();
    await expect(del(r, 'nope', { subject: 'Printer' }, SYSTEM)).rejects.toMatchObject({ code: 'RECORD_NOT_FOUND' });
  });

  it('a field the caller cannot read is refused 403, right or wrong, so the answer tells nothing', async () => {
    const r = await boot();
    for (const salary of [5000, 1]) {
      await expect(del(r, 'n1', { salary })).rejects.toMatchObject({ code: 'PERMISSION_DENIED', status: 403 });
    }
    // The recycle-bin manager's verb runs under its own operation name.
    await expect(r.engine.delete(NOTE, { where: { id: 'n1' }, permanent: true, context: { ...CALLER }, expect: { salary: 1 } } as never))
      .rejects.toMatchObject({ code: 'PERMISSION_DENIED' });
    expect(await r.stored('n1')).toBeTruthy();
  });

  it('misuse is refused before anything runs, naming delete', async () => {
    const r = await boot();
    await expect(r.engine.delete(NOTE, { where: { rating: 3 }, multi: true, context: SYSTEM, expect: { rating: 3 } } as never))
      .rejects.toThrow(/^delete\('qa_cas_note'\) option 'expect' is a by-id precondition, and this delete addresses rows by a predicate/);
    await expect(del(r, 'n1', {}, SYSTEM)).rejects.toThrow(/is empty/);
    await expect(del(r, 'n1', { nope: 1 }, SYSTEM)).rejects.toThrow(/does not declare/);
    await expect(del(r, 'n1', { rating: { $gt: 1 } }, SYSTEM)).rejects.toThrow(/compares by equality only/);
    expect(await r.stored('n1')).toBeTruthy();
  });
});
