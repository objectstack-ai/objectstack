// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#42787] Creating and updating a row of a WRITABLE federated object, through
 * the HTTP doors and the platform's whole write chain, on a remote table the
 * platform did not make.
 *
 * The registry injects the platform's columns (`owner_id`, the four audit
 * columns) into every object, federated ones included, and the platform
 * provisions none of them on a remote table. Two writers stamped them anyway
 * (the engine's audit hooks and the security plugin's owner stamp), so a create
 * and an update both named columns the remote table does not have, and the
 * database refused every one of them.
 *
 * SQLite runs always. SQL Server and Oracle, the two dialects the defect was
 * reported on, and PostgreSQL and MySQL, whose uuid and generated keys refused
 * the platform's id the same way (#43023), run where `OS_TEST_MSSQL_URL`,
 * `OS_TEST_ORACLE_URL`, `OS_TEST_POSTGRES_URL` and `OS_TEST_MYSQL_URL` name a
 * server and are a named skip otherwise; each cell's `expectEnv` set to `1`
 * turns that skip into a failure. No CI job provisions SQL Server or Oracle.
 */

import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Plugin, PluginContext } from '@objectstack/core';
import { SqlDriver, type SqlDriverConfig } from '@objectstack/driver-sql';
import type { IObjectQLEngine } from '@objectstack/spec/contracts';
import { bootStack, type VerifyStack } from '@objectstack/verify';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

interface Dialect {
  id: 'sqlite' | 'postgres' | 'mysql' | 'mssql' | 'oracle';
  /** The env var naming a live server; `undefined` for the dialect that needs none. */
  env?: string;
  expectEnv?: string;
  config(dir: string): SqlDriverConfig;
  /** The remote's own spelling of a column. */
  column(name: string): string;
  text: string;
  stamp: string;
  uuid?: string;
  uuidDefault?: string;
  identity?: string;
}

const DIALECTS: readonly Dialect[] = [
  {
    id: 'sqlite',
    config: (dir) => ({
      client: 'better-sqlite3',
      connection: { filename: join(dir, 'remote.db') },
      useNullAsDefault: true,
      schemaMode: 'external',
    }),
    column: (name) => name,
    text: 'text',
    stamp: 'text',
    identity: 'INTEGER PRIMARY KEY',
  },
  {
    id: 'postgres',
    env: 'OS_TEST_POSTGRES_URL',
    expectEnv: 'OS_EXPECT_LIVE_DIALECT_MATRIX',
    config: () => ({ client: 'pg', connection: process.env.OS_TEST_POSTGRES_URL!, schemaMode: 'external' }),
    column: (name) => name,
    text: 'varchar(100)',
    stamp: 'timestamptz',
    uuid: 'uuid PRIMARY KEY',
    uuidDefault: 'uuid DEFAULT gen_random_uuid() PRIMARY KEY',
    identity: 'bigint GENERATED ALWAYS AS IDENTITY (START WITH 100) PRIMARY KEY',
  },
  {
    id: 'mysql',
    env: 'OS_TEST_MYSQL_URL',
    expectEnv: 'OS_EXPECT_LIVE_DIALECT_MATRIX',
    config: () => ({ client: 'mysql2', connection: process.env.OS_TEST_MYSQL_URL!, schemaMode: 'external' }),
    column: (name) => name,
    text: 'varchar(100)',
    stamp: 'datetime(3)',
    uuid: 'binary(16) PRIMARY KEY',
    identity: 'bigint AUTO_INCREMENT PRIMARY KEY',
  },
  {
    id: 'mssql',
    env: 'OS_TEST_MSSQL_URL',
    expectEnv: 'OS_EXPECT_MSSQL_FEDERATION',
    config: () => {
      const u = new URL(process.env.OS_TEST_MSSQL_URL!);
      return {
        client: 'mssql',
        connection: {
          server: u.hostname,
          port: Number(u.port || 1433),
          user: decodeURIComponent(u.username),
          password: decodeURIComponent(u.password),
          database: u.pathname.slice(1) || 'master',
          options: { encrypt: false, trustServerCertificate: true },
        } as never,
        schemaMode: 'external',
      };
    },
    column: (name) => name,
    text: 'nvarchar(100)',
    stamp: 'datetime2(3)',
    uuid: 'uniqueidentifier NOT NULL PRIMARY KEY',
    uuidDefault: 'uniqueidentifier NOT NULL DEFAULT NEWSEQUENTIALID() PRIMARY KEY',
    identity: 'int IDENTITY(100,1) PRIMARY KEY',
  },
  {
    id: 'oracle',
    env: 'OS_TEST_ORACLE_URL',
    expectEnv: 'OS_EXPECT_LIVE_ORACLE',
    config: () => {
      const u = new URL(process.env.OS_TEST_ORACLE_URL!);
      return {
        client: 'oracledb',
        connection: {
          user: decodeURIComponent(u.username),
          password: decodeURIComponent(u.password),
          connectString: `${u.hostname}:${u.port || '1521'}${u.pathname}`,
        } as never,
        schemaMode: 'external',
      };
    },
    column: (name) => name.toUpperCase(),
    text: 'VARCHAR2(100)',
    stamp: 'TIMESTAMP(3)',
    uuid: 'RAW(16) NOT NULL PRIMARY KEY',
    uuidDefault: 'RAW(16) DEFAULT SYS_GUID() NOT NULL PRIMARY KEY',
    identity: 'NUMBER GENERATED ALWAYS AS IDENTITY (START WITH 100) PRIMARY KEY',
  },
];

const DATASOURCE = 'erp_42787';
const AUDIT = { created_at: 'datetime', updated_at: 'datetime', created_by: 'text', updated_by: 'text' } as const;

type Fixture = { object: string; key: keyof Pick<Dialect, 'uuid' | 'uuidDefault' | 'identity'> | 'varchar'; audit?: boolean };
const FIXTURES: readonly Fixture[] = [
  { object: 'fed42787_plain', key: 'varchar' },
  { object: 'fed42787_audited', key: 'varchar', audit: true },
  { object: 'fed42787_uuid', key: 'uuid' },
  { object: 'fed42787_uuid_default', key: 'uuidDefault' },
  { object: 'fed42787_identity', key: 'identity' },
];

/** The driver under the datasource's own name, which is how the engine resolves a plugin-registered one. */
class RemoteDriver extends SqlDriver {
  override name = DATASOURCE;
}

for (const dialect of DIALECTS) {
  const available = !dialect.env || !!process.env[dialect.env];
  if (!available) {
    const declare = process.env[dialect.expectEnv!] === '1' ? it : it.skip;
    declare(`[#42787] ${dialect.id}: ${dialect.env} names no server, the cell did not run`, () => {
      expect.fail(`${dialect.expectEnv}=1 but ${dialect.env} is unset`);
    });
    continue;
  }

  describe(`[#42787] a writable federated object without the platform's columns: ${dialect.id}`, () => {
    const dir = mkdtempSync(join(tmpdir(), 'fed-42787-'));
    const fixtures = FIXTURES.filter((f) => f.key === 'varchar' || dialect[f.key]);
    let remote: SqlDriver;
    let stack: VerifyStack;
    let ql: IObjectQLEngine;
    let token: string;

    const keyType = (f: Fixture): string =>
      f.key === 'varchar' ? `${dialect.text} NOT NULL PRIMARY KEY` : dialect[f.key]!;
    const q = (name: string): string => (dialect.id === 'mssql' ? `[${name}]` : dialect.id === 'mysql' ? `\`${name}\`` : `"${name}"`);
    const raw = (sql: string): Promise<unknown> => (remote as unknown as { knex: { raw(s: string): Promise<unknown> } }).knex.raw(sql);
    const drop = async (): Promise<void> => {
      for (const f of FIXTURES) await raw(`DROP TABLE ${q(dialect.column(f.object))}`).catch(() => undefined);
    };

    beforeAll(async () => {
      remote = new RemoteDriver(dialect.config(dir));
      await remote.connect();
      await drop();
      for (const f of fixtures) {
        const columns = [`${q(dialect.column('id'))} ${keyType(f)}`, `${q(dialect.column('title'))} ${dialect.text}`];
        if (f.audit) {
          for (const [name, type] of Object.entries(AUDIT)) {
            columns.push(`${q(dialect.column(name))} ${type === 'datetime' ? dialect.stamp : dialect.text}`);
          }
        }
        await raw(`CREATE TABLE ${q(dialect.column(f.object))} (${columns.join(', ')})`);
      }

      const driverPlugin: Plugin = {
        name: 'com.dogfood.driver-erp-42787',
        version: '1.0.0',
        init: async (ctx: PluginContext) => { ctx.registerService(`driver.${DATASOURCE}`, remote); },
      };
      const objects = fixtures.map((f) => {
        const fields: Record<string, unknown> = {
          id: { type: f.key === 'identity' ? 'number' : 'text', label: 'Id' },
          title: { type: 'text', label: 'Title' },
          ...(f.audit ? Object.fromEntries(Object.entries(AUDIT).map(([n, type]) => [n, { type, label: `Remote ${n}` }])) : {}),
        };
        const columnMap = Object.fromEntries(Object.keys(fields).map((n) => [dialect.column(n), n]).filter(([c, n]) => c !== n));
        return {
          name: f.object,
          label: f.object,
          datasource: DATASOURCE,
          external: {
            remoteName: dialect.column(f.object),
            writable: true,
            ...(Object.keys(columnMap).length > 0 ? { columnMap } : {}),
          },
          sharingModel: 'public_read_write',
          tenancy: { enabled: false },
          fields,
        };
      });
      stack = await bootStack({
        manifest: { id: 'com.dogfood.fed42787', namespace: 'fed42787', name: 'Federated writes', version: '1.0.0', type: 'app' },
        datasources: [{
          name: DATASOURCE,
          label: 'ERP',
          driver: DATASOURCE,
          schemaMode: 'external',
          config: {},
          external: { allowWrites: true, validation: { onMismatch: 'warn', checkOnBoot: false } },
        }],
        plugins: [driverPlugin],
      } as never);
      ql = stack.kernel.getService<IObjectQLEngine>('objectql');
      const registrar = ql as unknown as {
        registry: { registerObject(object: unknown): void };
        syncObjectSchema(name: string): Promise<void>;
      };
      for (const object of objects) {
        registrar.registry.registerObject(object);
        await registrar.syncObjectSchema(object.name);
      }
      token = await stack.signIn();
    }, 180_000);

    afterAll(async () => {
      try { await drop(); } catch { /* the server is the runner's */ }
      await stack?.stop?.();
      await remote?.disconnect().catch(() => undefined);
      rmSync(dir, { recursive: true, force: true });
    });

    const call = async (method: string, path: string, body: unknown): Promise<{ status: number; body: any }> => {
      const res = await stack.apiAs(token, method, path, body);
      return { status: res.status, body: await res.json() };
    };
    const recordOf = (body: any): Record<string, any> => body?.data?.record ?? body?.record ?? body?.data ?? body;

    for (const f of fixtures) {
      it(`${f.object}: POST answers 201 and PATCH answers 200, and the remote row holds both`, async () => {
        const created = await call('POST', `/data/${f.object}`, { title: 'first' });
        expect(created.status, JSON.stringify(created.body)).toBe(201);
        const record = recordOf(created.body);
        const id = record.id;
        expect(id, JSON.stringify(created.body)).toBeTruthy();
        if (f.key === 'uuid' || f.key === 'uuidDefault') expect(String(id)).toMatch(UUID);
        if (f.key === 'identity') expect(Number(id)).toBeGreaterThan(0);

        const patched = await call('PATCH', `/data/${f.object}/${id}`, { title: 'second' });
        expect(patched.status, JSON.stringify(patched.body)).toBe(200);
        const row = (await remote.findOne(f.object, { where: { id } }, { bypassTenantAudit: true }))!;
        expect(row.title).toBe('second');
        if (f.audit) {
          for (const column of Object.keys(AUDIT)) expect(row[column], column).toBeTruthy();
        } else {
          expect(Object.keys(row).sort()).toEqual(['id', 'title']);
        }
      });

      it(`${f.object}: the id a list shows opens, changes and deletes its row (#43139)`, async () => {
        // An empty id is no id, so the row is not stored without a key.
        const created = await call('POST', `/data/${f.object}`, { id: null, title: 'listed' });
        expect(created.status, JSON.stringify(created.body)).toBe(201);
        const blank = await call('POST', `/data/${f.object}`, { id: '', title: 'blank' });
        expect(blank.status, JSON.stringify(blank.body)).toBe(201);
        expect(String(recordOf(blank.body).id)).not.toMatch(/^0?$/);
        const get = async (path: string): Promise<{ status: number; body: any }> => {
          const res = await stack.apiAs(token, 'GET', path);
          return { status: res.status, body: await res.json() };
        };
        const listed = await get(`/data/${f.object}?title=listed`);
        const rows = (listed.body?.data?.records ?? listed.body?.records) as Array<{ id: unknown }>;
        expect(rows, JSON.stringify(listed.body)).toHaveLength(1);
        const id = rows[0]!.id;
        expect(id).toEqual(recordOf(created.body).id);
        const opened = await get(`/data/${f.object}/${id}`);
        expect([opened.status, recordOf(opened.body).title]).toEqual([200, 'listed']);
        expect((await call('PATCH', `/data/${f.object}/${id}`, { title: 'changed' })).status).toBe(200);
        expect((await remote.findOne(f.object, { where: { id } } as never, { bypassTenantAudit: true }))?.title).toBe('changed');
        const removed = await stack.apiAs(token, 'DELETE', `/data/${f.object}/${id}`);
        expect(removed.status).toBe(200);
        expect((await get(`/data/${f.object}/${id}`)).status).toBe(404);
      });

      it(`${f.object}: a batch insert lands, each row under its own key`, async () => {
        const user = (await ql.find('sys_user', { limit: 1, context: { isSystem: true } }))[0] as { id: string };
        const context = { userId: user.id, isSystem: true };
        const rows = (await ql.insert(f.object, [{ title: 'b1' }, { title: 'b2' }], { context } as never)) as unknown as Array<{ id: unknown; title: unknown }>;
        expect(rows.map((r) => r.title)).toEqual(['b1', 'b2']);
        for (const row of rows) {
          expect((await remote.findOne(f.object, { where: { id: row.id } }, { bypassTenantAudit: true }))?.title).toBe(row.title);
        }
        expect(new Set(rows.map((r) => String(r.id))).size).toBe(2);
      });
    }

    it('PATCH of a row the remote system wrote itself answers 200', async () => {
      const [table, id, title] = ['fed42787_plain', 'id', 'title'].map((n) => q(dialect.column(n)));
      await raw(`INSERT INTO ${table} (${id}, ${title}) VALUES ('theirs', 'before')`);
      const patched = await call('PATCH', '/data/fed42787_plain/theirs', { title: 'after' });
      expect(patched.status, JSON.stringify(patched.body)).toBe(200);
      expect((await remote.findOne('fed42787_plain', { where: { id: 'theirs' } }, { bypassTenantAudit: true }))?.title).toBe('after');
    });
  });
}
