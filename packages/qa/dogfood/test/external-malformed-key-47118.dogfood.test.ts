// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#47118] An id that no record of an external table can have (`abc` for a uuid
 * key) is the caller's mistake at every door: PATCH and DELETE answer the 400
 * that GET answers. They answered 403, "you do not have access to this record",
 * to an administrator too, because the row-level check reads the record first
 * and took the refusal of that read for a refusal of the person.
 *
 * What must not move: a person without the grant, a record a row rule keeps from
 * the person, and a row rule the driver will not compile stay a 403; and where
 * the database fails during the check, nothing is written.
 *
 * SQLite runs always. PostgreSQL and MySQL run where `OS_TEST_POSTGRES_URL` and
 * `OS_TEST_MYSQL_URL` name a server and are a named skip otherwise;
 * `OS_EXPECT_LIVE_DIALECT_MATRIX=1` turns that skip into a failure.
 */

import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Plugin, PluginContext } from '@objectstack/core';
import { SqlDriver, type SqlDriverConfig } from '@objectstack/driver-sql';
import { SecurityPlugin, securityDefaultPermissionSets } from '@objectstack/plugin-security';
import { Field, ObjectSchema } from '@objectstack/spec/data';
import { PermissionSetSchema } from '@objectstack/spec/security';
import { bootStack, type VerifyStack } from '@objectstack/verify';
import { ownMysqlDatabase, ownPostgresDatabase, type OwnDatabase } from './live-database.testkit.js';

const DATASOURCE = 'erp_47118';
/** Anybody with the grant changes its records. */
const OPEN = 'mk_open';
/** The same table; only its records with `closed` 0 may be changed. */
const RULED = 'mk_ruled';

const uuid = (digit: number): string => `${digit}`.repeat(8) + `-${digit}${digit}${digit}${digit}`.repeat(3) + `-${`${digit}`.repeat(12)}`;

interface Dialect {
  id: string;
  live?: { env: string; own: typeof ownPostgresDatabase };
  config(at: string): SqlDriverConfig;
  key: string;
  /** The key of row `n`, as a record answers it and as SQL writes it. */
  keyOf(n: number): string;
  literal(n: number): string;
  malformed: string;
}

const DIALECTS: readonly Dialect[] = [
  {
    id: 'sqlite', key: 'bigint', keyOf: (n) => String(n), literal: (n) => String(n), malformed: '1.5',
    config: (dir) => ({ client: 'better-sqlite3', connection: { filename: join(dir, 'remote.db') }, useNullAsDefault: true, schemaMode: 'external' }),
  },
  {
    id: 'postgres', live: { env: 'OS_TEST_POSTGRES_URL', own: ownPostgresDatabase }, key: 'uuid', keyOf: uuid, literal: (n) => `'${uuid(n)}'`, malformed: 'abc',
    config: (url) => ({ client: 'pg', connection: url, schemaMode: 'external' }),
  },
  {
    id: 'mysql', live: { env: 'OS_TEST_MYSQL_URL', own: ownMysqlDatabase }, key: 'binary(16)', keyOf: uuid, literal: (n) => `UNHEX('${uuid(n).replace(/-/g, '')}')`, malformed: 'abc',
    config: (url) => ({ client: 'mysql2', connection: url, schemaMode: 'external' }),
  },
];

/** The driver under the datasource's own name, whose reads can be made to fail. */
class RemoteDriver extends SqlDriver {
  override name = DATASOURCE;
  down = false;
  override async find(...args: Parameters<SqlDriver['find']>): ReturnType<SqlDriver['find']> {
    if (this.down) throw new Error('the remote system is down');
    return super.find(...args);
  }
  override async findOne(...args: Parameters<SqlDriver['findOne']>): ReturnType<SqlDriver['findOne']> {
    if (this.down) throw new Error('the remote system is down');
    return super.findOne(...args);
  }
}

const ALL = { allowRead: true, allowCreate: true, allowEdit: true, allowDelete: true };
const set = (name: string, grant: Record<string, boolean>, rules: ReadonlyArray<readonly [string, string]> = []) => PermissionSetSchema.parse({
  name, label: name, objects: { [OPEN]: grant, [RULED]: grant },
  rowLevelSecurity: rules.map(([operation, using]) => ({ name: `${name}_${operation}`, object: RULED, operation, using })),
});
const NOT_CLOSED = [['update', 'record.closed == 0'], ['delete', 'record.closed == 0']] as const;
const SETS = [
  set('mk_nothing', {}),
  set('mk_reader', { allowRead: true }),
  set('mk_editor', ALL, NOT_CLOSED),
  // `!=` on a JSON-stored column: the driver refuses it, so no read under this rule compiles.
  set('mk_broken', ALL, [...NOT_CLOSED, ['select', "record.tags != 'x'"]]),
];
const SYSTEM = { context: { isSystem: true } };

for (const dialect of DIALECTS) {
  const { live, malformed } = dialect;
  if (live && !process.env[live.env]) {
    const declare = process.env.OS_EXPECT_LIVE_DIALECT_MATRIX === '1' ? it : it.skip;
    declare(`[#47118] ${dialect.id}: ${live.env} names no server, the cell did not run`, () => {
      expect.fail(`OS_EXPECT_LIVE_DIALECT_MATRIX=1 but ${live.env} is unset`);
    });
    continue;
  }

  describe(`[#47118] an id no record of an external table can have: ${dialect.id}`, () => {
    const dir = mkdtempSync(join(tmpdir(), 'fed-47118-'));
    const [open, closed, missing] = [1, 2, 9].map(dialect.keyOf) as [string, string, string];
    let database: OwnDatabase | undefined;
    let remote: RemoteDriver;
    let stack: VerifyStack;
    const token: Record<string, string> = {};

    const ask = async (who: string, method: string, object: string, id: string) => {
      const res = await stack.apiAs(token[who]!, method, `/data/${object}/${id}`, method === 'PATCH' ? { title: 'changed' } : undefined);
      const body = (await res.json()) as { code?: string; error?: string };
      return { status: res.status, code: body.code, error: body.error };
    };
    const titles = async (): Promise<string[]> => (await remote.getKnex()('mk_doc').select('title')).map((row: { title: string }) => row.title).sort();

    beforeAll(async () => {
      if (live) database = await live.own(process.env[live.env]!, import.meta.url);
      remote = new RemoteDriver(dialect.config(database?.url ?? dir));
      await remote.connect();
      const sql = (statement: string) => remote.getKnex().raw(statement);
      await sql(`CREATE TABLE mk_doc (id ${dialect.key} PRIMARY KEY, title varchar(40), closed integer, tags varchar(40), owner_id varchar(64))`);
      await sql(`INSERT INTO mk_doc (id, title, closed) VALUES (${dialect.literal(1)}, 'open', 0), (${dialect.literal(2)}, 'closed', 1)`);
      const driverPlugin: Plugin = {
        name: 'com.dogfood.driver-erp-47118',
        version: '1.0.0',
        init: async (ctx: PluginContext) => { ctx.registerService(`driver.${DATASOURCE}`, remote); },
      };
      const fields = { title: Field.text({ label: 'Title' }), closed: Field.number({ label: 'Closed' }), tags: { type: 'tags' as const, label: 'Tags' }, owner_id: Field.lookup('sys_user', { label: 'Owner' }) };
      const external = { remoteName: 'mk_doc', writable: true };
      stack = await bootStack({
        manifest: { id: 'com.dogfood.mk47118', namespace: 'mk', name: 'Malformed keys', version: '1.0.0', type: 'app' },
        datasources: [{
          name: DATASOURCE, label: 'ERP', driver: DATASOURCE, schemaMode: 'external', config: {},
          external: { allowWrites: true, validation: { onMismatch: 'warn', checkOnBoot: false } },
        }],
        objects: [
          ObjectSchema.create({ name: OPEN, label: 'Open', sharingModel: 'public_read_write', datasource: DATASOURCE, external, fields }),
          ObjectSchema.create({ name: RULED, label: 'Ruled', sharingModel: 'public_read', datasource: DATASOURCE, external, fields }),
        ],
        plugins: [driverPlugin],
      } as never, {
        security: new SecurityPlugin({ defaultPermissionSets: [...securityDefaultPermissionSets, ...SETS], fallbackPermissionSet: 'mk_nothing' }),
      } as never);
      token.admin = await stack.signIn();
      const ql = await stack.kernel.getServiceAsync<any>('objectql');
      for (const who of ['nobody', 'reader', 'editor', 'broken']) {
        const email = `${who}@verify.test`;
        token[who] = await stack.signUp(email);
        const [user] = await ql.find('sys_user', { where: { email }, limit: 1, ...SYSTEM });
        // The closed record is somebody else's, so neither the rule nor its owner lets the editor change it.
        if (who === 'editor') await remote.getKnex()('mk_doc').where({ closed: 0 }).update({ owner_id: user.id });
        if (who === 'reader') await remote.getKnex()('mk_doc').where({ closed: 1 }).update({ owner_id: user.id });
        if (who !== 'nobody') await ql.insert('sys_user_permission_set', { user_id: user.id, permission_set: `mk_${who}` }, SYSTEM);
      }
    }, 180_000);

    afterAll(async () => {
      await stack?.stop?.();
      await remote?.disconnect().catch(() => undefined);
      await database?.drop();
      rmSync(dir, { recursive: true, force: true });
    });

    it.each(['admin', 'editor'])('%s: PATCH and DELETE answer what GET answers', async (who) => {
      for (const object of [OPEN, RULED]) {
        const read = await ask(who, 'GET', object, malformed);
        expect([read.status, read.code], JSON.stringify(read)).toEqual([400, 'INVALID_FILTER']);
        expect(await ask(who, 'PATCH', object, malformed), object).toEqual(read);
        expect(await ask(who, 'DELETE', object, malformed), object).toEqual(read);
      }
      expect((await ask(who, 'PATCH', OPEN, missing)).status).toBe(404);
    });

    it('a person without the grant keeps the 403, in the same words whether the id names a record, none, or can name none', async () => {
      for (const who of ['nobody', 'reader']) {
        for (const method of ['PATCH', 'DELETE']) {
          const answer = await ask(who, method, OPEN, open);
          expect(answer, `${who} ${method}`).toMatchObject({ status: 403, code: 'PERMISSION_DENIED' });
          for (const id of [closed, missing, malformed]) expect(await ask(who, method, OPEN, id), `${who} ${method} ${id}`).toEqual(answer);
        }
      }
    });

    it('a record a row rule keeps from the person keeps the 403', async () => {
      for (const method of ['PATCH', 'DELETE']) {
        expect(await ask('editor', method, RULED, closed), method).toMatchObject({ status: 403, code: 'PERMISSION_DENIED' });
      }
    });

    it('a row rule that does not compile keeps the 403 for every id a record can have', async () => {
      expect(await ask('broken', 'GET', RULED, open)).toMatchObject({ status: 400, code: 'INVALID_FILTER' });
      for (const method of ['PATCH', 'DELETE']) {
        const answer = await ask('broken', method, RULED, open);
        expect(answer, method).toMatchObject({ status: 403, code: 'PERMISSION_DENIED' });
        for (const id of [closed, missing]) expect(await ask('broken', method, RULED, id), `${method} ${id}`).toEqual(answer);
        expect(await ask('broken', method, RULED, malformed), method).toMatchObject({ status: 400, code: 'INVALID_FILTER' });
      }
    });

    it('a database that fails during the check refuses the write, and says nothing of the id', async () => {
      remote.down = true;
      try {
        for (const method of ['PATCH', 'DELETE']) {
          for (const id of [open, malformed]) {
            expect((await ask('admin', method, OPEN, id)).status, `${method} ${id}`).toBeGreaterThanOrEqual(500);
          }
        }
      } finally {
        remote.down = false;
      }
      expect(await titles()).toEqual(['closed', 'open']);
    });

    it('CONTROL: the same editor changes and deletes a record the rule leaves to them', async () => {
      expect((await ask('editor', 'PATCH', RULED, open)).status).toBe(200);
      expect(await titles()).toEqual(['changed', 'closed']);
      expect((await ask('editor', 'DELETE', RULED, open)).status).toBe(200);
      expect(await titles()).toEqual(['closed']);
    });
  });
}
