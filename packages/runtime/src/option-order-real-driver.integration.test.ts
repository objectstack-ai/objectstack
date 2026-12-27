// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#43735] A list sorted by a select field, read through the data API's own
 * `findData`, comes back in the order its options are declared: on SQLite, and
 * on the remote face of the Turso driver, which writes its own statements.
 *
 * The codes are chosen so that their alphabet is not the declared order: by
 * the stored code the ascending list would read high, low, normal. Every other
 * database is measured on the driver (`sql-driver-43735-option-order.test.ts`).
 */

import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createClient } from '@libsql/client';
import { afterEach, describe, expect, it } from 'vitest';
import { SqlDriver } from '@objectstack/driver-sql';
import { TursoDriver } from '@objectstack/driver-turso';
import { ObjectStackProtocolImplementation } from '@objectstack/metadata-protocol';
import { ObjectQL } from '@objectstack/objectql';

const options = (...values: string[]) => values.map((value) => ({ label: value.toUpperCase(), value }));
const TICKET = {
  name: 'oo_ticket',
  label: 'Ticket',
  tenancy: { enabled: false },
  fields: {
    title: { name: 'title', type: 'text' },
    priority: { name: 'priority', type: 'select', options: options('low', 'normal', 'high') },
    severity: { name: 'severity', type: 'select', picklist: 'oo_severity' },
  },
};
const PACKAGE = {
  id: 'com.test.option.order',
  name: 'option-order',
  picklists: [{ name: 'oo_severity', label: 'Severity', options: options('minor', 'major') }],
  picklistExtensions: [{ extend: 'oo_severity', options: options('blocker') }],
  objects: [TICKET],
};

/** `archived` is written past the engine: the rows a retired option leaves behind. */
const ROWS = [
  { id: 't1', title: 'a', priority: 'high', severity: 'major' },
  { id: 't2', title: 'b', priority: 'low', severity: 'blocker' },
  { id: 't3', title: 'c', priority: 'normal', severity: 'major' },
  { id: 't4', title: 'd', priority: null, severity: null },
  { id: 't5', title: 'e', priority: 'archived', severity: 'minor' },
  { id: 't6', title: 'f', priority: 'low', severity: 'minor' },
];

const cleanups: Array<() => unknown> = [];
afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup();
});

const FACES: Array<[string, () => SqlDriver]> = [
  ['driver-sql on SQLite', () => new SqlDriver({
    client: 'better-sqlite3', connection: { filename: ':memory:' }, useNullAsDefault: true,
  })],
  ['driver-turso, remote', () => {
    const dir = mkdtempSync(join(tmpdir(), 'os-option-order-'));
    const client = createClient({ url: `file:${join(dir, 'remote.db')}` });
    cleanups.push(() => rmSync(dir, { recursive: true, force: true }), () => client.close());
    return new TursoDriver({ url: 'libsql://option-order.example.turso.io', client });
  }],
];

describe.each(FACES)('[#43735] a list sorted by an option field: %s', (_face, make) => {
  async function open() {
    const driver = make();
    cleanups.push(() => driver.disconnect());
    await driver.connect();
    const engine = new ObjectQL();
    engine.registerDriver(driver as never, true);
    engine.registerApp(PACKAGE as never);
    await engine.init();
    await driver.syncSchema(TICKET.name, engine.getSchema(TICKET.name) as never);
    for (const row of ROWS) await driver.create(TICKET.name, { ...row }, { bypassTenantAudit: true } as never);
    const protocol = new ObjectStackProtocolImplementation(engine as never);
    const read = async (query: Record<string, unknown>): Promise<unknown[]> => {
      const answer = await protocol.findData({ object: TICKET.name, query, context: { isSystem: true } } as never);
      return (answer as { records: Array<{ id: unknown }> }).records.map((row) => row.id);
    };
    return { engine, read };
  }

  it('ascending is the dropdown, descending its reverse; an unlisted value, then an empty one, last in both', async () => {
    const { read } = await open();
    expect(await read({ orderBy: ['priority', 'title'] })).toEqual(['t2', 't6', 't3', 't1', 't5', 't4']);
    expect(await read({ orderBy: ['-priority', 'title'] })).toEqual(['t1', 't3', 't2', 't6', 't5', 't4']);
  });

  it('a field bound to a shared picklist: the resolved list, an extension\'s options after the owner\'s', async () => {
    const { read } = await open();
    expect(await read({ orderBy: ['severity', 'title'] })).toEqual(['t5', 't6', 't1', 't3', 't2', 't4']);
  });

  it('beside a filter, page by page: the pages join up to the list', async () => {
    const { read } = await open();
    const query = { where: { title: { $ne: 'c' } }, orderBy: ['-priority', 'title'] };
    const paged: unknown[] = [];
    for (let offset = 0; offset < 6; offset += 2) paged.push(...await read({ ...query, limit: 2, offset }));
    expect(paged).toEqual(['t1', 't2', 't6', 't5', 't4']);
    expect(await read(query)).toEqual(paged);
  });

  it('findOne answers the first record of that order', async () => {
    const { engine } = await open();
    const first = await engine.findOne(TICKET.name, {
      where: { title: { $ne: 'zz' } }, orderBy: [{ field: 'priority', order: 'desc' }], context: { isSystem: true },
    });
    expect(first?.id).toBe('t1');
  });

  it('a range filter goes on comparing the stored code', async () => {
    const { read } = await open();
    expect(await read({ where: { priority: { $gt: 'high' } }, orderBy: ['priority', 'title'] })).toEqual(['t2', 't6', 't3']);
  });
});
