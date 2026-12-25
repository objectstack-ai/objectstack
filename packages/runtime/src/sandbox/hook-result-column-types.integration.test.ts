// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * What a driver reads from date, time and number columns passes a hook body
 * unchanged: a body that leaves a value alone leaves the driver's own value,
 * with its type, on `ctx.result`.
 *
 * On a table the engine writes and reads itself, on SQLite always and on
 * PostgreSQL when `OS_TEST_POSTGRES_URL` names a server. The expected values
 * are the ones the same read answers before any hook is bound.
 */

import { afterEach, describe, expect, it } from 'vitest';
import { ObjectQL, bindHooksToEngine } from '@objectstack/objectql';
import { SqlDriver } from '@objectstack/driver-sql';
import { hookBodyRunnerFactory } from './body-runner.js';
import { QuickJSScriptRunner } from './quickjs-runner.js';

type Row = Record<string, any>;

const OBJECT = {
  name: 'hrc_ledger',
  fields: {
    label: { type: 'text' }, day: { type: 'date' }, at: { type: 'datetime' }, clock: { type: 'time' },
    amount: { type: 'number' }, price: { type: 'currency', scale: 2 }, share: { type: 'percent', scale: 4 }, paid: { type: 'boolean' },
  },
};
const ROWS = [
  { id: 'a', label: 'one', day: '2026-03-01', at: '2026-03-01T10:00:00.123Z', clock: '09:30:00', amount: 1234567.891, price: 19.99, share: 0.1234, paid: true },
  { id: 'b', label: 'two', day: null, at: null, clock: null, amount: 0, price: null, share: null, paid: false },
];
const SYS = { context: { isSystem: true } } as const;
const ORDERED = { orderBy: [{ field: 'id', order: 'asc' as const }], ...SYS };

const PG_URL = process.env.OS_TEST_POSTGRES_URL;
const DIALECTS = [
  { name: 'sqlite', config: { client: 'better-sqlite3', connection: { filename: ':memory:' }, useNullAsDefault: true } },
  ...(PG_URL ? [{ name: 'postgres', config: { client: 'pg', connection: PG_URL } }] : []),
];

/** Each body with the label it leaves on a row. */
const BODIES: Array<[name: string, source: string, label: (l: string) => string]> = [
  ['only reads', `for (const r of [ctx.result].flat()) String(r.day) + r.amount;`, (l) => l],
  ['changes another key in place', `for (const r of [ctx.result].flat()) r.label += '!';`, (l) => `${l}!`],
  ['rebuilds the record', `const f = (r) => ({ ...r, label: r.label + '!' }); ctx.result = Array.isArray(ctx.result) ? ctx.result.map(f) : f(ctx.result);`, (l) => `${l}!`],
];

let engine: ObjectQL | undefined;
let driver: SqlDriver | undefined;
afterEach(async () => {
  if (PG_URL) await driver?.dropTable(OBJECT.name).catch(() => undefined);
  await engine?.destroy();
  engine = driver = undefined;
});

const kindOf = (v: unknown): string => (v instanceof Date ? 'Date' : v === null ? 'null' : typeof v);
const kinds = (rows: Row[]) => rows.map((r) => Object.fromEntries(Object.entries(r).map(([k, v]) => [k, kindOf(v)])));

describe.each(DIALECTS)('date, time and number columns through a hook body ($name)', ({ config }) => {
  it.each(BODIES)('a body that %s', async (_name, source, label) => {
    driver = new SqlDriver(config as any);
    const ql = (engine = new ObjectQL());
    ql.registerDriver(driver as any, true);
    await ql.init();
    ql.registry.registerObject(OBJECT as any);
    await driver.dropTable(OBJECT.name).catch(() => undefined);
    await driver.initObjects([OBJECT]);
    await ql.insert(OBJECT.name, ROWS, SYS);

    const read = async () => [
      ...((await ql.find(OBJECT.name, ORDERED)) as Row[]),
      (await ql.findOne(OBJECT.name, { where: { id: 'a' }, ...SYS })) as Row,
    ];
    const without = await read();
    expect(without[0], 'the columns hold what was written').toMatchObject({ amount: 1234567.891, price: 19.99, share: 0.1234, paid: true });
    expect(new Date(without[0].at).toISOString()).toBe(ROWS[0].at);

    const bodyRunner = hookBodyRunnerFactory(new QuickJSScriptRunner(), { ql, appId: 'hrc' } as any);
    bindHooksToEngine(ql, [{ name: 'shape', object: OBJECT.name, events: ['afterFind'], body: { language: 'js', source } }] as any, { packageId: 'hrc', bodyRunner } as any);
    const withHook = await read();
    expect(withHook).toStrictEqual(without.map((r) => ({ ...r, label: label(r.label) })));
    expect(kinds(withHook)).toEqual(kinds(without));
  }, 60_000);
});
