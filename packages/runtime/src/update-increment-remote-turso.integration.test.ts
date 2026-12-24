// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#44246] A by-id update's `increment` (`UpdateIncrementOptions`) through the
 * engine on a REMOTE Turso database, where no transaction can hold a row lock:
 *
 *  - in one server process, buyers of one row wait for each other, so stock
 *    never sells twice and nobody is refused while there is some left;
 *  - with two processes stock never sells twice either, and a buyer the other
 *    process overtook gets `409 CONCURRENT_UPDATE` and is served on repeating.
 *
 * The remote transport talks to a SQLite file through `@libsql/client`, the
 * double the driver's own remote pins use, each trip made slow enough for the
 * buyers to overlap. Two engines on two drivers stand for two processes. The
 * driver half is pinned in driver-turso's `turso-44246-increment.test.ts`.
 *
 * And as a second datasource: a system log object there is written from inside
 * a transaction of the default one, outside it, by the same compare.
 */

import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createClient, type Client } from '@libsql/client';
import { ObjectQL } from '@objectstack/objectql';
import { SqlDriver } from '@objectstack/driver-sql';
import { TursoDriver } from '@objectstack/driver-turso';

const SHELF = 'turso_increment_shelf';
const ITEM = 'turso_increment_item';
const OBJECTS = [
  {
    name: SHELF, label: 'Shelf',
    fields: {
      name: { name: 'name', type: 'text' as const },
      on_hand: { name: 'on_hand', type: 'summary' as const, summaryOperations: { object: ITEM, function: 'sum', field: 'qty' } },
    },
  },
  {
    name: ITEM, label: 'Item',
    fields: {
      name: { name: 'name', type: 'text' as const },
      shelf: { name: 'shelf', type: 'master_detail' as const, reference: SHELF },
      qty: { name: 'qty', type: 'number' as const, label: 'In stock' },
    },
  },
];
const SYSTEM = { isSystem: true, tenantId: 'org_default' };

let dir: string;
const closing: Array<() => unknown> = [];
beforeEach(() => { dir = mkdtempSync(join(tmpdir(), 'os-increment-remote-')); });
afterEach(async () => {
  for (const close of closing.splice(0)) await close();
  rmSync(dir, { recursive: true, force: true });
});

/** The client with a pause before each trip, once `slow` is set. */
function withTrips(client: Client, trip: { slow: boolean }): Client {
  return new Proxy(client, {
    get(target, key) {
      const member = Reflect.get(target, key) as unknown;
      if (typeof member !== 'function') return member;
      if (key !== 'execute' && key !== 'batch') return member.bind(target);
      return async (...args: unknown[]) => {
        if (trip.slow) await new Promise((resolve) => setTimeout(resolve, 3));
        return member.apply(target, args);
      };
    },
  });
}

async function serverProcess(trip: { slow: boolean }): Promise<ObjectQL> {
  const client = createClient({ url: `file:${join(dir, 'remote.db')}` });
  const driver = new TursoDriver({ url: 'libsql://increment.example.turso.io', client: withTrips(client, trip) });
  const engine = new ObjectQL();
  engine.registerDriver(driver as never, true);
  await engine.init();
  expect(driver.transportMode).toBe('remote');
  for (const object of OBJECTS) engine.registry.registerObject(object as never);
  await engine.syncSchemas();
  closing.push(() => engine.destroy(), () => client.close());
  return engine;
}

const buy = (engine: ObjectQL, by: number) =>
  engine.update(ITEM, { id: 'i1' }, { context: SYSTEM, increment: { qty: { by: -by, min: 0 } } } as never)
    .then(() => 'ok', (e: { code?: string }) => e.code ?? String(e));
const count = (answers: string[], code: string) => answers.filter((answer) => answer === code).length;

describe('[#44246] by-id update `increment` on a remote Turso database', () => {
  it('one process, 40 buyers of 3 with 50 in stock: sixteen are served, the rest are told there is too little', async () => {
    const trip = { slow: false };
    const engine = await serverProcess(trip);
    await engine.insert(SHELF, { id: 's1', name: 'A' }, { context: SYSTEM } as never);
    await engine.insert(ITEM, { id: 'i1', name: 'Bolt', shelf: 's1', qty: 50 }, { context: SYSTEM } as never);
    trip.slow = true;
    const answers = await Promise.all(Array.from({ length: 40 }, () => buy(engine, 3)));
    expect([count(answers, 'ok'), count(answers, 'INCREMENT_OUT_OF_BOUNDS')]).toEqual([16, 24]);
    expect(await engine.findOne(ITEM, { where: { id: 'i1' }, context: SYSTEM } as never)).toMatchObject({ qty: 2 });
    expect(await engine.findOne(SHELF, { where: { id: 's1' }, context: SYSTEM } as never)).toMatchObject({ on_hand: 2 });
  }, 30_000);

  it('two processes: nothing is sold twice, and a buyer who was overtaken is served on repeating', async () => {
    const trip = { slow: false };
    const engines = [await serverProcess(trip), await serverProcess(trip)];
    await engines[0]!.insert(SHELF, { id: 's1', name: 'A' }, { context: SYSTEM } as never);
    await engines[0]!.insert(ITEM, { id: 'i1', name: 'Bolt', shelf: 's1', qty: 20 }, { context: SYSTEM } as never);
    trip.slow = true;
    let overtaken = 0;
    const patient = async (engine: ObjectQL): Promise<string> => {
      for (;;) {
        const answer = await buy(engine, 1);
        if (answer !== 'CONCURRENT_UPDATE') return answer;
        overtaken += 1;
      }
    };
    const answers = await Promise.all(Array.from({ length: 24 }, (_, i) => patient(engines[i % 2]!)));
    expect([count(answers, 'ok'), count(answers, 'INCREMENT_OUT_OF_BOUNDS')]).toEqual([20, 4]);
    expect(overtaken, 'the two processes met at least once, or this case shows nothing').toBeGreaterThan(0);
    expect(await engines[1]!.findOne(ITEM, { where: { id: 'i1' }, context: SYSTEM } as never)).toMatchObject({ qty: 0 });
  }, 30_000);

  it('a system log object there, inside a transaction of another datasource: written outside it, and never past its bound', async () => {
    const LOG = 'turso_increment_log';
    const client = createClient({ url: `file:${join(dir, 'log.db')}` });
    const main = new SqlDriver({ client: 'better-sqlite3', connection: { filename: ':memory:' }, useNullAsDefault: true } as never);
    const remote = new TursoDriver({ url: 'libsql://increment.example.turso.io', client });
    Object.defineProperty(remote, 'name', { value: 'logs' });
    const engine = new ObjectQL();
    engine.registerDriver(main as never, true);
    engine.registerDriver(remote as never);
    await engine.init();
    closing.push(() => engine.destroy(), () => client.close());
    engine.registry.registerObject({ name: LOG, label: 'Log', datasource: 'logs', lifecycle: { class: 'audit' }, fields: { hits: { name: 'hits', type: 'number' } } } as never);
    await engine.syncSchemas();
    await engine.insert(LOG, { id: 'l1', hits: 1 }, { context: SYSTEM } as never);
    expect(engine.getDriverForObject(LOG)).toBe(remote);
    const hit = (context: object, max?: number) =>
      engine.update(LOG, { id: 'l1' }, { context, increment: { hits: { by: 1, ...(max === undefined ? {} : { max }) } } } as never);

    await expect(engine.transaction(async (context: object) => {
      await expect(hit(context, 2)).resolves.toMatchObject({ hits: 2 });
      await expect(hit(context, 2)).rejects.toMatchObject({ code: 'INCREMENT_OUT_OF_BOUNDS', status: 409 });
      const statement = remote.incrementById.bind(remote);
      remote.incrementById = async (...args) => {
        await remote.update(LOG, 'l1', { hits: 7 }, { bypassTenantAudit: true } as never);
        return statement(...args);
      };
      await expect(hit(context), 'another writer came between the read and the statement').rejects.toMatchObject({ code: 'CONCURRENT_UPDATE', status: 409 });
      // The increment's own number is the last one written.
      remote.incrementById = statement;
      await expect(hit(context)).resolves.toMatchObject({ hits: 8 });
      throw new Error('undo');
    }, SYSTEM as never)).rejects.toThrow('undo');
    expect(await engine.findOne(LOG, { where: { id: 'l1' }, context: SYSTEM } as never), 'not undone with the transaction').toMatchObject({ hits: 8 });
  }, 30_000);
});
