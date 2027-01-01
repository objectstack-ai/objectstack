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
 * Over SQLite, whose driver refuses `1.5` for a whole-number key. A uuid key on a
 * live PostgreSQL and MySQL is asked in `external-key-not-id-46593.dogfood.test.ts`.
 */

import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Plugin, PluginContext } from '@objectstack/core';
import { SqlDriver } from '@objectstack/driver-sql';
import { SecurityPlugin, securityDefaultPermissionSets } from '@objectstack/plugin-security';
import { Field, ObjectSchema } from '@objectstack/spec/data';
import { PermissionSetSchema } from '@objectstack/spec/security';
import { bootStack, type VerifyStack } from '@objectstack/verify';

const DATASOURCE = 'erp_47118';
/** Anybody with the grant changes its records. */
const OPEN = 'mk_open';
/** The same table; only its records with `closed` 0 may be changed. */
const RULED = 'mk_ruled';

const OPEN_ID = '1';
const CLOSED_ID = '2';
const MISSING_ID = '9';
const MALFORMED_ID = '1.5';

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

describe('[#47118] an id no record of an external table can have', () => {
  const dir = mkdtempSync(join(tmpdir(), 'fed-47118-'));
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
    remote = new RemoteDriver({ client: 'better-sqlite3', connection: { filename: join(dir, 'remote.db') }, useNullAsDefault: true, schemaMode: 'external' });
    await remote.connect();
    const sql = (statement: string) => remote.getKnex().raw(statement);
    await sql(`CREATE TABLE mk_doc (id bigint PRIMARY KEY, title varchar(40), closed integer, tags varchar(40), owner_id varchar(64))`);
    await sql(`INSERT INTO mk_doc (id, title, CLOSED_ID) VALUES (${OPEN_ID}, 'open', 0), (${CLOSED_ID}, 'closed', 1)`);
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
    rmSync(dir, { recursive: true, force: true });
  });

  it.each(['admin', 'editor'])('%s: PATCH and DELETE answer what GET answers', async (who) => {
    for (const object of [OPEN, RULED]) {
      const read = await ask(who, 'GET', object, MALFORMED_ID);
      expect([read.status, read.code], JSON.stringify(read)).toEqual([400, 'INVALID_FILTER']);
      expect(await ask(who, 'PATCH', object, MALFORMED_ID), object).toEqual(read);
      expect(await ask(who, 'DELETE', object, MALFORMED_ID), object).toEqual(read);
    }
    expect((await ask(who, 'PATCH', OPEN, MISSING_ID)).status).toBe(404);
  });

  it('a person without the grant keeps the 403, in the same words whether the id names a record, none, or can name none', async () => {
    for (const who of ['nobody', 'reader']) {
      for (const method of ['PATCH', 'DELETE']) {
        const answer = await ask(who, method, OPEN, OPEN_ID);
        expect(answer, `${who} ${method}`).toMatchObject({ status: 403, code: 'PERMISSION_DENIED' });
        for (const id of [CLOSED_ID, MISSING_ID, MALFORMED_ID]) expect(await ask(who, method, OPEN, id), `${who} ${method} ${id}`).toEqual(answer);
      }
    }
  });

  it('a record a row rule keeps from the person keeps the 403', async () => {
    for (const method of ['PATCH', 'DELETE']) {
      expect(await ask('editor', method, RULED, CLOSED_ID), method).toMatchObject({ status: 403, code: 'PERMISSION_DENIED' });
    }
  });

  it('a row rule that does not compile keeps the 403 for every id a record can have', async () => {
    expect(await ask('broken', 'GET', RULED, OPEN_ID)).toMatchObject({ status: 400, code: 'INVALID_FILTER' });
    for (const method of ['PATCH', 'DELETE']) {
      const answer = await ask('broken', method, RULED, OPEN_ID);
      expect(answer, method).toMatchObject({ status: 403, code: 'PERMISSION_DENIED' });
      for (const id of [CLOSED_ID, MISSING_ID]) expect(await ask('broken', method, RULED, id), `${method} ${id}`).toEqual(answer);
      expect(await ask('broken', method, RULED, MALFORMED_ID), method).toMatchObject({ status: 400, code: 'INVALID_FILTER' });
    }
  });

  it('a database that fails during the check refuses the write, and says nothing of the id', async () => {
    remote.down = true;
    try {
      for (const method of ['PATCH', 'DELETE']) {
        for (const id of [OPEN_ID, MALFORMED_ID]) {
          expect((await ask('admin', method, OPEN, id)).status, `${method} ${id}`).toBeGreaterThanOrEqual(500);
        }
      }
    } finally {
      remote.down = false;
    }
    expect(await titles()).toEqual(['closed', 'open']);
  });

  it('CONTROL: the same editor changes and deletes a record the rule leaves to them', async () => {
    expect((await ask('editor', 'PATCH', RULED, OPEN_ID)).status).toBe(200);
    expect(await titles()).toEqual(['changed', 'closed']);
    expect((await ask('editor', 'DELETE', RULED, OPEN_ID)).status).toBe(200);
    expect(await titles()).toEqual(['closed']);
  });
});
