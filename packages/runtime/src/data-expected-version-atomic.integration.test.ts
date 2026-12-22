// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#42745] `expectedVersion` / `If-Match` admits ONE writer.
 *
 * The data door read the row, compared the token and then wrote without a
 * condition. The read cannot decide a race: 8 parallel PATCHes holding one
 * version all answered 200, on PostgreSQL 16 and on SQLite, and each save
 * silently replaced the one before it. A DELETE racing a PATCH took the edit
 * it had never seen away with the row. The version now rides the statement.
 *
 * Measured through the real door (`ObjectStackProtocolImplementation`), the
 * real engine and the real SQL driver. The SQLite cell runs everywhere. The
 * PostgreSQL and MySQL cells run where `OS_TEST_POSTGRES_URL` /
 * `OS_TEST_MYSQL_URL` are set and are named skips otherwise; no CI job sets
 * them for this file. What CI measures on both servers is the statement itself,
 * in driver-sql's `sql-driver-42745-conditional-write-one-winner.test.ts`.
 */

import { afterEach, describe, expect, it, vi } from 'vitest';
import { ObjectQL } from '@objectstack/objectql';
import { SqlDriver } from '@objectstack/driver-sql';
import { ObjectStackProtocolImplementation } from '@objectstack/metadata-protocol';
import { SecurityPlugin } from '@objectstack/plugin-security';
import { PermissionSetSchema } from '@objectstack/spec/security';

const NOTE = 'os42745_note';
const ORDER = 'os42745_order';
const LINE = 'os42745_line';
/** A federated (ADR-0015) object, and the remote table it is bound to. */
const REMOTE = 'os42745_remote';
const REMOTE_TABLE = 'os42745_remote_rows';
const TABLES = [LINE, ORDER, NOTE, REMOTE_TABLE];

const OBJECTS = [
  {
    name: NOTE, label: 'Note', sharingModel: 'public_read_write', tenancy: { enabled: false },
    fields: {
      title: { type: 'text', label: 'Title' },
      origin: { type: 'text', label: 'Origin', readonly: true },
    },
  },
  {
    name: ORDER, label: 'Order', sharingModel: 'public_read_write', tenancy: { enabled: false },
    fields: {
      title: { type: 'text', label: 'Title' },
      // Each removed line recomputes this, so the cascade itself could move the
      // order's `updated_at` under the delete that walks it.
      line_count: { type: 'summary', label: 'Lines', summaryOperations: { object: LINE, function: 'count' } },
    },
  },
  {
    name: LINE, label: 'Line', sharingModel: 'controlled_by_parent', tenancy: { enabled: false },
    fields: {
      title: { type: 'text', label: 'Title' },
      order: { type: 'master_detail', label: 'Order', reference: ORDER },
    },
  },
];

const SYSTEM = { isSystem: true } as const;
/** `updated_at` moves at the millisecond: let the clock pass the version just read. */
const tick = () => new Promise((r) => setTimeout(r, 5));

interface Cell { label: string; env: string | null; config: () => ConstructorParameters<typeof SqlDriver>[0] | null }
const CELLS: Cell[] = [
  { label: 'SQLite', env: null, config: () => ({ client: 'better-sqlite3', connection: { filename: ':memory:' }, useNullAsDefault: true }) },
  {
    label: 'PostgreSQL', env: 'OS_TEST_POSTGRES_URL',
    config: () => (process.env.OS_TEST_POSTGRES_URL ? { client: 'pg', connection: process.env.OS_TEST_POSTGRES_URL, pool: { min: 0, max: 10 } } : null),
  },
  {
    label: 'MySQL', env: 'OS_TEST_MYSQL_URL',
    config: () => (process.env.OS_TEST_MYSQL_URL ? { client: 'mysql2', connection: process.env.OS_TEST_MYSQL_URL, pool: { min: 0, max: 10 } } : null),
  },
];

const code = (r: PromiseSettledResult<unknown>) => (r.status === 'fulfilled' ? 'ok' : String((r.reason as { code?: unknown })?.code ?? r.reason));
const tally = (rs: PromiseSettledResult<unknown>[]) => rs.map(code).sort();

for (const cell of CELLS) {
  const config = cell.config();
  if (!config) {
    describe(`[#42745] one version admits one writer (${cell.label})`, () => {
      it.skip(`set ${cell.env} to run this cell`, () => {});
    });
    continue;
  }
  describe(`[#42745] one version admits one writer (${cell.label})`, { timeout: 60_000 }, () => {
    let driver: SqlDriver;
    let engine: ObjectQL;
    let services: Map<string, unknown>;
    let door: ObjectStackProtocolImplementation;

    const dropTables = async () => {
      const knex = (driver as unknown as { knex: { schema: { dropTableIfExists(t: string): Promise<unknown> } } }).knex;
      for (const t of TABLES) await knex.schema.dropTableIfExists(t);
    };
    const boot = async () => {
      driver = new SqlDriver(config);
      await dropTables();
      engine = new ObjectQL();
      engine.registerDriver(driver as never, true);
      await engine.init();
      for (const o of OBJECTS) engine.registry.registerObject(o as never, 'com.objectstack.qa.os42745');
      await engine.syncSchemas();
      services = new Map();
      door = new ObjectStackProtocolImplementation(engine as never, () => services as never);
    };
    afterEach(async () => {
      try { await dropTables(); } finally { await engine.destroy(); }
    });

    const stored = (object: string, id: string) =>
      engine.findOne(object, { where: { id }, context: SYSTEM } as never) as Promise<Record<string, any> | null>;
    const seed = async (object = NOTE) => {
      const row = await engine.insert(object, { title: 'as read' }, { context: SYSTEM } as never) as { id: string };
      const version = String((await stored(object, row.id))!.updated_at);
      await tick();
      return { id: row.id, version };
    };
    const patch = (id: string, title: string, expectedVersion: string, context: object = SYSTEM) =>
      door.updateData({ object: NOTE, id, data: { title }, expectedVersion, context });
    const remove = (id: string, expectedVersion: string, object = NOTE, context: object = SYSTEM) =>
      door.deleteData({ object, id, expectedVersion, context });

    it('8 parallel PATCHes: one 200, seven 409, and the row holds the winner', async () => {
      await boot();
      for (let round = 0; round < 10; round++) {
        const { id, version } = await seed();
        const results = await Promise.allSettled([...Array(8).keys()].map((i) => patch(id, `writer ${i}`, version)));
        expect(tally(results)).toEqual([...Array(7).fill('CONCURRENT_UPDATE'), 'ok']);

        const winner = results.findIndex((r) => r.status === 'fulfilled');
        const row = (await stored(NOTE, id))!;
        expect(row.title).toBe(`writer ${winner}`);
        // Every loser is told what to resolve against, as a sequential one is.
        for (const r of results) {
          if (r.status === 'fulfilled') continue;
          expect(r.reason).toMatchObject({ status: 409, currentVersion: row.updated_at, currentRecord: { id, title: `writer ${winner}` } });
        }
      }
    });

    it('a PATCH and a DELETE with one version: never both', async () => {
      await boot();
      for (let round = 0; round < 20; round++) {
        const { id, version } = await seed();
        const [edit, del] = await Promise.allSettled([patch(id, 'edited', version), remove(id, version)]);
        const row = await stored(NOTE, id);
        if (edit.status === 'fulfilled') {
          expect(code(del)).toBe('CONCURRENT_UPDATE');
          expect(row?.title).toBe('edited');
        } else {
          expect([code(edit), code(del)]).toEqual(['RECORD_NOT_FOUND', 'ok']);
          expect(row).toBeNull();
        }
      }
    });

    it('8 parallel DELETEs: one 200, and a row already gone is still 404', async () => {
      await boot();
      const { id, version } = await seed();
      const results = await Promise.allSettled([...Array(8)].map(() => remove(id, version)));
      expect(tally(results)).toEqual([...Array(7).fill('RECORD_NOT_FOUND'), 'ok']);
    });

    it('an edit landing after the check: neither write goes through, and nothing the delete walked is lost', async () => {
      await boot();
      const { id, version } = await seed(ORDER);
      await engine.insert(LINE, { title: 'line', order: id }, { context: SYSTEM } as never);
      const current = String((await stored(ORDER, id))!.updated_at);
      expect(current, 'fixture: the roll-up moved the version').not.toBe(version);
      await tick();
      // The other writer lands between the check's read and the statement.
      const fired = vi.fn();
      engine.registerHook('beforeDelete', async (ctx: { input?: { id?: unknown } }) => {
        if (ctx.input?.id !== id || fired.mock.calls.length > 0) return;
        fired();
        await engine.update(ORDER, { id, title: 'edited meanwhile' }, { context: SYSTEM } as never);
      }, { object: ORDER, packageId: 'com.objectstack.qa.os42745' } as never);

      await expect(remove(id, current, ORDER)).rejects.toMatchObject({
        code: 'CONCURRENT_UPDATE', status: 409, currentRecord: { title: 'edited meanwhile' },
      });
      expect(fired).toHaveBeenCalledTimes(1);
      expect((await stored(ORDER, id))?.title).toBe('edited meanwhile');
      expect(await engine.count(LINE, { where: { order: id }, context: SYSTEM } as never)).toBe(1);
    });

    it('a guarded DELETE whose own cascade recomputes the row still goes through', async () => {
      await boot();
      const { id } = await seed(ORDER);
      for (const title of ['a', 'b']) await engine.insert(LINE, { title, order: id }, { context: SYSTEM } as never);
      const current = String((await stored(ORDER, id))!.updated_at);
      await tick();
      await expect(remove(id, current, ORDER)).resolves.toMatchObject({ success: true });
      expect(await stored(ORDER, id)).toBeNull();
      expect(await engine.count(LINE, { where: { order: id }, context: SYSTEM } as never)).toBe(0);
    });

    it('a PATCH racing a DELETE that walks a cascade: never both, and the lines go only with the order', async () => {
      await boot();
      for (let round = 0; round < 10; round++) {
        const { id } = await seed(ORDER);
        await engine.insert(LINE, { title: 'a', order: id }, { context: SYSTEM } as never);
        const version = String((await stored(ORDER, id))!.updated_at);
        await tick();
        const [edit, del] = await Promise.allSettled([
          door.updateData({ object: ORDER, id, data: { title: 'edited' }, expectedVersion: version, context: SYSTEM }),
          remove(id, version, ORDER),
        ]);
        const lines = await engine.count(LINE, { where: { order: id }, context: SYSTEM } as never);
        expect([code(edit), code(del), (await stored(ORDER, id))?.title, lines]).toEqual(edit.status === 'fulfilled'
          ? ['ok', 'CONCURRENT_UPDATE', 'edited', 1]
          : ['RECORD_NOT_FOUND', 'ok', undefined, 0]);
      }
    });

    // A row an old release stamped is read as the ISO instant and stored in a
    // spelling no comparison on the column matches. Refusing it would be a 409
    // that reloading never clears.
    if (cell.label === 'SQLite') {
      it.each(['2026-08-30 10:19:25', '2026-08-30T10:19:25Z', 1788085165947])(
        'a version stored by an old release (%s) is still accepted, and a stale token on it still refused',
        async (spelling) => {
          await boot();
          const restamp = (id: string) => (driver as any).knex(NOTE).where({ id }).update({ updated_at: spelling });
          const { id } = await seed();
          await restamp(id);
          const version = String((await stored(NOTE, id))!.updated_at);
          await expect(patch(id, 'stale', '2001-01-01T00:00:00.000Z')).rejects.toMatchObject({ code: 'CONCURRENT_UPDATE' });
          await expect(patch(id, 'edited', version)).resolves.toMatchObject({ record: { title: 'edited' } });
          await restamp(id);
          await expect(remove(id, version)).resolves.toMatchObject({ success: true });
        },
      );
    }

    it('a PATCH whose every key is read-only writes nothing, and a stale version on it is still refused', async () => {
      await boot();
      const { id, version } = await seed();
      const caller = { userId: 'usr_1' };
      const after = vi.fn();
      engine.registerHook('afterUpdate', after, { object: NOTE } as never);
      const readOnly = (expectedVersion: string) =>
        door.updateData({ object: NOTE, id, data: { origin: 'forged' }, expectedVersion, context: caller });

      await expect(readOnly(version)).resolves.toMatchObject({ record: { title: 'as read', updated_at: version } });
      expect(after).not.toHaveBeenCalled();
      expect(String((await stored(NOTE, id))!.updated_at), 'the version other clients hold did not move').toBe(version);

      // An edit landing after the check, before the no-op answers.
      const edit = vi.fn(async () => {
        if (edit.mock.calls.length === 1) await engine.update(NOTE, { id, title: 'edited meanwhile' }, { context: SYSTEM } as never);
      });
      engine.registerHook('beforeUpdate', edit, { object: NOTE } as never);
      await expect(readOnly(version)).rejects.toMatchObject({
        code: 'CONCURRENT_UPDATE', status: 409, currentRecord: { title: 'edited meanwhile' },
      });
    });

    it.each([
      ['the platform injects updated_at', {}],
      ['nothing declares updated_at', { systemFields: false }],
    ])('a federated object over a remote updated_at keeps the answer it had (%s)', async (_label, extra) => {
      await boot();
      const knex = (driver as any).knex;
      await knex.schema.createTable(REMOTE_TABLE, (t: any) => {
        t.string('id').primary();
        t.string('title');
        t.timestamp('updated_at');
      });
      const at = '2026-08-30T10:19:25.000Z';
      await knex(REMOTE_TABLE).insert({ id: 'r1', title: 'as read', updated_at: cell.label === 'SQLite' ? at : new Date(at) });
      engine.registry.registerObject({
        name: REMOTE, label: 'Remote', sharingModel: 'public_read_write', tenancy: { enabled: false },
        external: { remoteName: REMOTE_TABLE, writable: true },
        fields: { title: { type: 'text', label: 'Title' } },
        ...extra,
      } as never, 'com.objectstack.qa.os42745');
      await engine.syncSchemas();
      const version = async () => String((await stored(REMOTE, 'r1'))!.updated_at);

      const seen = await version();
      expect(Date.parse(seen), 'fixture: the read serves the remote column').toBe(Date.parse(at));
      await expect(
        engine.delete(REMOTE, { where: { id: 'r1' }, context: SYSTEM, expect: { updated_at: seen } } as never),
        'control: the engine does refuse the comparison',
      ).rejects.toThrow('no stored column to compare');

      const write = (title: string, expectedVersion: string) =>
        door.updateData({ object: REMOTE, id: 'r1', data: { title }, expectedVersion, context: SYSTEM });
      await expect(write('stale', '2001-01-01T00:00:00.000Z')).rejects.toMatchObject({ code: 'CONCURRENT_UPDATE' });
      await expect(write('edited', seen)).resolves.toMatchObject({ record: { title: 'edited' } });
      await expect(remove('r1', await version(), REMOTE)).resolves.toMatchObject({ success: true });
      expect(await stored(REMOTE, 'r1')).toBeNull();
    });

    it('a caller who cannot read updated_at keeps the answer it had: 200, not 403', async () => {
      await boot();
      const set = PermissionSetSchema.parse({
        name: 'qa_hidden_stamp',
        objects: { [NOTE]: { allowRead: true, allowCreate: true, allowEdit: true, allowDelete: true } },
        fields: { [`${NOTE}.updated_at`]: { readable: false, editable: false } },
      });
      const ctx = {
        logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() },
        registerService: (name: string, svc: unknown) => { services.set(name, svc); },
        hook: () => undefined,
        getService: (name: string) => {
          if (name === 'manifest') return { register: vi.fn() };
          if (name === 'objectql') return engine;
          if (name === 'metadata') {
            return {
              get: async (type: string, name: string) => (type === 'permission' ? (name === set.name ? set : null) : engine.getSchema(name)) ?? null,
              list: async () => [set],
            };
          }
          throw new Error(`service not registered: ${name}`);
        },
      };
      const plugin = new SecurityPlugin({ fallbackPermissionSet: 'qa_hidden_stamp' });
      await plugin.init(ctx as never);
      await plugin.start(ctx as never);
      const caller = { userId: 'usr_1', permissions: ['qa_hidden_stamp'], posture: 'MEMBER' };

      const { id, version } = await seed();
      const seen = await engine.findOne(NOTE, { where: { id }, context: caller } as never) as Record<string, unknown>;
      expect(seen, 'fixture: the caller reads the row').toBeTruthy();
      expect('updated_at' in seen, 'fixture: and not its version').toBe(false);
      await expect(
        engine.delete(NOTE, { where: { id }, context: caller, expect: { updated_at: version } } as never),
        'control: the engine does refuse this caller the comparison',
      ).rejects.toMatchObject({ code: 'PERMISSION_DENIED' });

      await expect(patch(id, 'edited', version, caller)).resolves.toMatchObject({ record: { title: 'edited' } });
      const next = String((await stored(NOTE, id))!.updated_at);
      await expect(remove(id, next, NOTE, caller)).resolves.toMatchObject({ success: true });
    });
  });
}
