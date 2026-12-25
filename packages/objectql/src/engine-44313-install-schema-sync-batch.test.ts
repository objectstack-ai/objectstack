// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.
//
// #44313 — an install asks `ObjectQL.syncSchemas()` for the tables of every
// registered object. On a driver that syncs a list in one go it hands over the
// list, as the boot sync does, instead of one object at a time: on a remote
// database that was several round trips for every object of the deployment.

import { describe, it, expect } from 'vitest';
import { ObjectQL } from './engine.js';

const object = (name: string, rest: Record<string, unknown> = {}) =>
  ({ name, label: name, fields: { id: { type: 'text' }, title: { type: 'text' } }, ...rest }) as any;

function setUp(options: { batch: boolean; refused?: string; name?: string }) {
  const calls: string[] = [];
  const refuse = (names: string[]) => {
    if (options.refused && names.includes(options.refused)) throw new Error(`cannot create ${options.refused}`);
  };
  const driver = {
    name: options.name ?? 'default',
    supports: { batchSchemaSync: options.batch },
    async syncSchema(name: string) {
      calls.push(`one ${name}`);
      refuse([name]);
    },
    async syncSchemasBatch(list: Array<{ object: string; schema: { name: string } }>) {
      const names = list.map((entry) => entry.object);
      expect(list.map((entry) => entry.schema.name)).toEqual(names);
      calls.push(`batch ${names.join(' ')}`);
      refuse(names);
    },
    async registerExternalObject(schema: { name: string }) {
      calls.push(`bind ${schema.name}`);
    },
    async find() {
      return [];
    },
  };
  return { calls, driver: driver as any };
}

function engineWith(...drivers: any[]) {
  const logged: Array<{ level: string; message: string; args: unknown[] }> = [];
  const at = (level: string) => (message: string, ...args: unknown[]) => void logged.push({ level, message: String(message), args });
  const engine = new ObjectQL({ logger: { debug: at('debug'), info: at('info'), warn: at('warn'), error: at('error') } } as any);
  drivers.forEach((driver, i) => engine.registerDriver(driver, i === 0));
  return { engine, of: (level: string) => logged.filter((entry) => entry.level === level && /sync/i.test(entry.message)) };
}

describe('#44313 — ObjectQL.syncSchemas() on a driver that syncs a list of objects', () => {
  it('hands over every object in one call', async () => {
    const { calls, driver } = setUp({ batch: true });
    const { engine, of } = engineWith(driver);
    for (const name of ['invoice', 'payment', 'receipt']) engine.registerObject(object(name));
    await engine.syncSchemas();
    expect(calls).toEqual(['batch invoice payment receipt']);
    expect([...of('warn'), ...of('error')]).toEqual([]);
  });

  it('keeps one call an object on a driver that does not declare it, whatever members it has', async () => {
    const { calls, driver } = setUp({ batch: false });
    const { engine } = engineWith(driver);
    for (const name of ['invoice', 'payment']) engine.registerObject(object(name));
    await engine.syncSchemas();
    expect(calls).toEqual(['one invoice', 'one payment']);
  });

  it('one list per driver', async () => {
    const main = setUp({ batch: true });
    const other = setUp({ batch: true, name: 'archive' });
    const { engine } = engineWith(main.driver, other.driver);
    engine.registerObject(object('invoice'));
    engine.registerObject(object('old_invoice', { datasource: 'archive' }));
    engine.registerObject(object('payment'));
    await engine.syncSchemas();
    expect(main.calls).toEqual(['batch invoice payment']);
    expect(other.calls).toEqual(['batch old_invoice']);
  });

  it('a federated object stays out of the list: it is bound without DDL', async () => {
    const { calls, driver } = setUp({ batch: true });
    const { engine } = engineWith(driver);
    engine.registerObject(object('invoice'));
    engine.registerObject(object('remote_order', { external: { remoteName: 'orders' } }));
    await engine.syncSchemas();
    expect(calls.sort()).toEqual(['batch invoice', 'bind remote_order']);
  });

  it('a refused list is synced one by one: the refused object is named, the others get their tables', async () => {
    const { calls, driver } = setUp({ batch: true, refused: 'payment' });
    const { engine, of } = engineWith(driver);
    for (const name of ['invoice', 'payment', 'receipt']) engine.registerObject(object(name));
    await engine.syncSchemas();
    expect(calls).toEqual(['batch invoice payment receipt', 'one invoice', 'one payment', 'one receipt']);
    expect(of('warn')).toHaveLength(1);
    expect(of('error').map((entry) => entry.args[1])).toEqual([{ object: 'payment', tableName: 'payment', driver: 'default' }]);
    expect((of('error')[0]!.args[0] as Error).message).toBe('cannot create payment');
  });
});
