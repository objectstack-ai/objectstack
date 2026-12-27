// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#43956] On remote Turso, an object saved again without its `external` block
 * stops reaching the old external table even when creating its own table fails.
 *
 * The three remote schema doors replaced the binding only after their DDL had
 * succeeded. When it failed, reads answered the external table's rows and an
 * insert landed there with no error. The local face already binds before its
 * DDL (#43780).
 */

import { afterAll, afterEach, describe, expect, it } from 'vitest';
import { createClient } from '@libsql/client';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { TursoDriver } from './turso-driver.js';

const text = { type: 'text' };
const FIELDS = { name: text };
const EXTERNAL = { name: 'fed_cust', external: { remoteName: 'custx' }, fields: FIELDS };
const MANAGED = { name: 'fed_cust', fields: FIELDS };

const scratch = mkdtempSync(join(tmpdir(), 'turso-43956-'));
let files = 0;
const open: Array<() => unknown> = [];
afterEach(async () => {
  for (const close of open.splice(0).reverse()) await close();
});
afterAll(() => rmSync(scratch, { recursive: true, force: true }));

/** A remote-mode driver over a file holding the external table `custx`, bound as `fed_cust`. */
async function setup({ ddlFails }: { ddlFails: boolean }) {
  const url = `file:${join(scratch, `${files++}.db`)}`;
  const bench = createClient({ url });
  open.push(() => bench.close());
  await bench.batch([
    'create table custx (id text primary key, name text)',
    `insert into custx values ('x1', 'external row')`,
    // A view under the object's own name makes its CREATE TABLE fail.
    ...(ddlFails ? ['create view fed_cust as select id, name from custx'] : []),
  ], 'write');
  const driver = new TursoDriver({ url: 'libsql://bench.turso.io', client: createClient({ url }) });
  (driver as unknown as { logger: unknown }).logger = { warn() {}, error() {}, info() {}, debug() {} };
  expect(driver.transportMode).toBe('remote');
  await driver.connect();
  open.push(() => driver.disconnect());
  driver.registerExternalObject(EXTERNAL as never);
  expect((await driver.find('fed_cust', {})).map((r: any) => r.name)).toEqual(['external row']);
  const externalNames = async () => (await bench.execute('select name from custx order by name')).rows.map((r) => r.name);
  return { driver, bench, externalNames };
}

const DOORS = {
  syncSchema: (d: TursoDriver) => d.syncSchema('fed_cust', MANAGED),
  initObjects: (d: TursoDriver) => d.initObjects([MANAGED]),
  syncSchemasBatch: (d: TursoDriver) => d.syncSchemasBatch([{ object: 'fed_cust', schema: MANAGED }]),
} as const;

for (const [door, sync] of Object.entries(DOORS)) {
  describe(`[#43956] remote ${door} without the external block`, () => {
    it('when the DDL fails, reads and writes no longer reach the old external table', async () => {
      const { driver, externalNames } = await setup({ ddlFails: true });
      await expect(sync(driver)).rejects.toThrow();

      // The binding is the object's own name now, as on the local face.
      expect((driver as unknown as { physicalTableByObject: Record<string, string> }).physicalTableByObject.fed_cust)
        .toBe('fed_cust');
      // A write goes to `fed_cust` (a view), which the database refuses: nothing lands in `custx`.
      await expect(driver.create('fed_cust', { id: 'n1', name: 'new row' })).rejects.toThrow();
      expect(await externalNames()).toEqual(['external row']);
      await expect(driver.updateMany('fed_cust', [['id', '=', 'x1']] as never, { name: 'changed' })).rejects.toThrow();
      await expect(driver.deleteMany('fed_cust', [['id', '=', 'x1']] as never)).rejects.toThrow();
      expect(await externalNames()).toEqual(['external row']);
    });

    it('when the DDL succeeds, reads and writes go to the own table, as before', async () => {
      const { driver, bench, externalNames } = await setup({ ddlFails: false });
      await sync(driver);

      expect(await driver.find('fed_cust', {})).toEqual([]);
      await driver.create('fed_cust', { id: 'n1', name: 'new row' });
      expect((await driver.find('fed_cust', {})).map((r: any) => r.name)).toEqual(['new row']);
      expect(await externalNames()).toEqual(['external row']);
      const own = (await bench.execute('select name from fed_cust')).rows.map((r) => r.name);
      expect(own).toEqual(['new row']);
    });
  });
}
