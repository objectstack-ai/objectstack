// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#44539] A stored roll-up total and the realtime event of a write are computed
 * from the stored row, whatever an app's hook puts into the answer.
 *
 * The real engine over a real `SqlDriver` (SQLite): a statement here is about
 * rows the database holds. Every case runs one write twice, once with a hook
 * that changes nothing and once with one that shapes the answer, and compares
 * the parents' stored totals and the published events. A driver that answers a
 * boolean as a number is `packages/objectql/src/hook-stored-row.test.ts`.
 */

import { describe, it, expect, afterEach } from 'vitest';
import { ObjectQL } from '@objectstack/objectql';
import { SqlDriver } from '@objectstack/driver-sql';

type Hook = (ctx: any) => void;

const PRIORITIES = [100, -1_000_000, 1_000_000];
const VOLATILE = new Set(['created_at', 'updated_at', 'timestamp']);
const drivers: SqlDriver[] = [];

afterEach(async () => {
  for (const driver of drivers.splice(0)) await driver.disconnect();
});

const PARENT = {
  name: 'par', label: 'Parent', tenancy: { enabled: false },
  fields: {
    name: { name: 'name', type: 'text' },
    total: { name: 'total', type: 'summary', summaryOperations: { object: 'item', field: 'amount', function: 'sum', relationshipField: 'parent' } },
  },
};
const ITEM = {
  name: 'item', label: 'Item', tenancy: { enabled: false },
  fields: {
    name: { name: 'name', type: 'text' },
    amount: { name: 'amount', type: 'number' },
    meta: { name: 'meta', type: 'json' },
    passphrase: { name: 'passphrase', type: 'password' },
    parent: { name: 'parent', type: 'lookup', reference: 'par' },
    __search: { name: '__search', type: 'text', hidden: true, readonly: true, system: true, searchable: false },
    done: { name: 'done', type: 'boolean' },
  },
};

/** Three parents and one child under `P`; then `write`, with `hook` on `event`. */
async function run(write: (engine: ObjectQL) => Promise<unknown>, event: string, hook: Hook, priority = 100) {
  const driver = new SqlDriver({ client: 'better-sqlite3', connection: { filename: ':memory:' }, useNullAsDefault: true });
  drivers.push(driver);
  const engine = new ObjectQL();
  engine.registerDriver(driver as never, true);
  await engine.init();
  for (const object of [PARENT, ITEM]) {
    engine.registry.registerObject(object as never);
    await driver.syncSchema(object.name, engine.registry.getObject(object.name) as never);
  }
  // What the search plugin does: it writes the companion column before the save.
  for (const phase of ['beforeInsert', 'beforeUpdate']) {
    engine.registerHook(phase, (ctx: any) => { if (ctx.input.data?.name) ctx.input.data.__search = `S-${ctx.input.data.name}`; }, { object: 'item' });
  }
  for (const id of ['P', 'Q', 'R']) await engine.insert('par', { id, name: id });
  await engine.insert('item', { id: 'seed', name: 'seed', amount: 1, meta: { a: { b: 1 } }, parent: 'P' });

  const events: any[] = [];
  engine.setRealtimeService({
    publish: async (e: any) => { events.push(e.payload); }, subscribe: async () => '', unsubscribe: async () => {},
  } as never);
  engine.registerHook(event, hook as never, { object: 'item', priority });
  const answer = await write(engine);
  const totals: Record<string, unknown> = {};
  for (const id of ['P', 'Q', 'R']) totals[id] = Number(((await driver.findOne('par', { where: { id } } as never)) as any).total ?? 0);
  return {
    answer: answer as any,
    totals,
    events: JSON.parse(JSON.stringify(
      events.filter((e) => e.object === 'item').map(({ id: _uuid, ...rest }) => rest),
      (key, value) => (VOLATILE.has(key) ? undefined : value),
    )),
  };
}

const row = (id: string, amount: number, parent = 'P') => ({ id, name: `n-${id}`, amount, meta: { a: { b: 1 } }, passphrase: 'x', done: true, parent });
const bulk = { where: { parent: 'P' }, multi: true };

const CREATES = {
  create: (e: ObjectQL) => e.insert('item', row('one', 5)),
  'batch create': (e: ObjectQL) => e.insert('item', [row('one', 5), row('two', 7, 'Q')]),
};
const UPDATES = {
  update: (e: ObjectQL) => e.update('item', { id: 'seed', name: 'uno', amount: 9 }),
  'update to another parent': (e: ObjectQL) => e.update('item', { id: 'seed', parent: 'Q' }),
};

const ANSWERS: Record<string, Hook> = {
  'assigned, with another parent and amount': (c) => { c.result = { ...c.result, parent: 'R', amount: 999, name: 'ANSWER' }; },
  'edited in place': (c) => { Object.assign(c.result, { parent: 'R', amount: 999, name: 'ANSWER' }); },
  'a nested value edited in place': (c) => { c.result.meta.a.b = 'ANSWER'; },
  'another `id`': (c) => { c.result = { ...c.result, id: 'another' }; },
  '`id` edited in place': (c) => { c.result.id = 'another'; },
  'no `id`': (c) => { delete c.result.id; },
  'the parent left out': (c) => { delete c.result.parent; },
  '`null`': (c) => { c.result = null; },
  'a payload value and an `id` on the input': (c) => { c.input.data.name = 'ANSWER'; c.input.data.parent = 'R'; c.input.id = 'another'; },
};

describe('the stored roll-up and the event of a write', () => {
  for (const [event, writes] of [['afterInsert', CREATES], ['afterUpdate', UPDATES]] as const) {
    describe.each(Object.entries(writes))('%s', (_name, write) => {
      it.each(Object.entries(ANSWERS))('are those of the stored row: %s', async (_shape, hook) => {
        const plain = await run(write, event, () => {});
        expect(plain.events.length).toBeGreaterThan(0);
        for (const priority of PRIORITIES) {
          const shaped = await run(write, event, hook, priority);
          expect(shaped.totals).toEqual(plain.totals);
          expect(shaped.events).toEqual(plain.events);
        }
      });
    });
  }

  it('a before hook that edits the pre-image in place: an update to another parent moves both totals', async () => {
    const { totals } = await run(UPDATES['update to another parent'], 'beforeUpdate', (c) => { c.previous.parent = 'R'; });
    expect(totals).toEqual({ P: 0, Q: 1, R: 0 });
  });

  it.each(['beforeUpdate', 'afterUpdate'])('bulk update, the pre-image edited in place (%s): both totals move', async (event) => {
    const { totals, events } = await run((e) => e.update('item', { parent: 'Q' }, bulk as never), event, (c) => {
      c.previous.parent = 'R';
      if (c.result) { c.result.parent = 'R'; c.result.amount = 999; }
      if (event === 'afterUpdate') c.input.data = { parent: 'R' };
    });
    expect(totals).toEqual({ P: 0, Q: 1, R: 0 });
    expect(events).toEqual([{ type: 'data.records.updated', object: 'item', matched: 1 }]);
  });

  it.each(['beforeDelete', 'afterDelete'])('delete by id, the pre-image and the input edited (%s): its parent\'s total and its own id', async (event) => {
    const { totals, events } = await run((e) => e.delete('item', { where: { id: 'seed' } }), event, (c) => {
      c.previous.parent = 'R';
      c.previous.id = 'another';
      if (event === 'afterDelete') { c.input.id = 'another'; c.result = false; }
    });
    expect(totals).toEqual({ P: 0, Q: 0, R: 0 });
    expect(events).toEqual([{ type: 'data.record.deleted', object: 'item', recordId: 'seed' }]);
  });

  it.each(['beforeDelete', 'afterDelete'])('bulk delete, the pre-image edited in place (%s): the stored parent\'s total', async (event) => {
    const { totals } = await run((e) => e.delete('item', bulk as never), event, (c) => { c.previous.parent = 'R'; });
    expect(totals).toEqual({ P: 0, Q: 0, R: 0 });
  });

  it('the caller still gets the hook\'s answer, and the stored record where an insert is left without one', async () => {
    for (const [event, write] of [['afterInsert', CREATES.create], ['afterUpdate', UPDATES.update]] as const) {
      expect((await run(write, event, ANSWERS['edited in place']!)).answer).toMatchObject({ parent: 'R', amount: 999, name: 'ANSWER' });
      const { answer } = await run(write, event, ANSWERS['`null`']!);
      if (event === 'afterInsert') expect(answer).toMatchObject({ id: 'one', parent: 'P', amount: 5, name: 'n-one' });
      else expect(answer).toBeNull();
    }
  });

  it('the search companion column is on no event', async () => {
    for (const [event, write] of [['afterInsert', CREATES.create], ['afterInsert', CREATES['batch create']], ['afterUpdate', UPDATES.update]] as const) {
      const { events } = await run(write, event, (c) => { if (c.result) c.result.extra = 1; });
      expect(events.length).toBeGreaterThan(0);
      for (const e of events) {
        expect(e.after).not.toHaveProperty('__search');
        expect(e.changes ?? {}).not.toHaveProperty('__search');
        expect(e.after).not.toHaveProperty('extra');
      }
    }
  });
});
