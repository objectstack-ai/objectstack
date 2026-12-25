// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#44798] An action whose record somebody else holds, through the `/actions`
 * door, on a real PostgreSQL: answered inside the time limit while the other
 * transaction is still open, with nothing stored, then or later.
 *
 * Runs only with `OS_TEST_POSTGRES_URL` set and is a named skip without it. It
 * creates a database of its own on that server and removes it at the end.
 */

import { randomBytes } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { defineStack } from '@objectstack/spec';
import { createDefaultDatasourceDriverFactory } from '@objectstack/service-datasource';
// Paid at collection: the harness's boot loads it lazily (check:test-source-alias).
import '@objectstack/service-automation';

import { bootStack, type VerifyStack } from './harness.js';
import { VERIFY_SCHEMA_PREFIX } from './postgres-store.js';
import { warmUpBoot } from './boot-warm-up.testkit.js';

const SERVER_URL = process.env.OS_TEST_POSTGRES_URL;
if (SERVER_URL) await warmUpBoot();

const BOOT_TIMEOUT = 120_000;
const LIMIT_MS = 3_000;
const STOCK = 'lra_stock';
const DOC = 'lra_doc';

const action = (name: string, source: string) => ({
  name,
  label: name,
  objectName: STOCK,
  type: 'script' as const,
  locations: [],
  params: [
    { name: 'free', label: 'Free', type: 'text' as const, required: true },
    { name: 'held', label: 'Held', type: 'text' as const, required: true },
  ],
  body: {
    language: 'js' as const,
    source,
    capabilities: ['api.read', 'api.write', 'api.transaction'] as ('api.read' | 'api.write' | 'api.transaction')[],
    timeoutMs: 1_000,
  },
});
const take = (param: string) => `await ctx.api.object('${STOCK}').update({ id: input.${param}, on_hand: 7 });`;

const app = () =>
  defineStack({
    manifest: { id: 'com.example.locked-record', namespace: 'lra', version: '0.0.1', type: 'app', name: 'Locked Record' },
    objects: [
      { name: STOCK, label: 'Stock', sharingModel: 'public_read_write', fields: { on_hand: { type: 'number', label: 'On Hand' } } },
      { name: DOC, label: 'Doc', sharingModel: 'public_read_write', fields: { stock: { type: 'text', label: 'Stock' } } },
    ],
    actions: [
      action('lra_in_transaction', `return await ctx.api.transaction(async () => { ${take('free')} ${take('held')} return 1; });`),
      action('lra_first_write', `${take('held')} return 1;`),
      action('lra_through_a_hook', `await ctx.api.object('${DOC}').insert({ stock: input.held }); return 1;`),
      action('lra_after_a_write', `${take('free')} ${take('held')} return 1;`),
    ],
    hooks: [
      {
        name: 'lra_doc_takes_stock',
        object: DOC,
        events: ['beforeInsert'],
        body: {
          language: 'js',
          capabilities: ['api.write'],
          source: `await ctx.api.object('${STOCK}').update({ id: ctx.input.stock, on_hand: 7 });`,
        },
      },
    ],
  } as Parameters<typeof defineStack>[0]);

describe.skipIf(!SERVER_URL)('an action whose record somebody else holds (OS_TEST_POSTGRES_URL)', () => {
  type Sql = (statement: string) => Promise<Array<Record<string, unknown>>>;
  const database = `verify_test_${randomBytes(6).toString('hex')}`;
  const connections: Array<() => Promise<unknown>> = [];
  let server: Sql;
  let other: Sql;
  let stack: VerifyStack;
  let token: string;
  let table: string;

  const connectTo = async (url: string): Promise<Sql> => {
    const handle = await createDefaultDatasourceDriverFactory().create({
      name: 'locked-record-test',
      driver: 'postgres',
      config: { url },
      pool: { min: 0, max: 1 },
    });
    await handle.connect?.();
    connections.unshift(async () => handle.disconnect?.());
    const driver = handle.driver as { execute(s: string): Promise<{ rows: Array<Record<string, unknown>> }> };
    return async (statement) => (await driver.execute(statement)).rows;
  };

  beforeAll(async () => {
    const own = new URL(SERVER_URL!);
    own.pathname = `/${database}`;
    server = await connectTo(SERVER_URL!);
    await server(`CREATE DATABASE ${database}`);
    vi.stubEnv('OS_SANDBOX_WALL_CEILING_MS', String(LIMIT_MS));
    stack = await bootStack(app(), { databaseDriver: 'postgres', databaseUrl: own.href });
    token = await stack.signUp('clerk@verify.test');
    other = await connectTo(own.href);
    const [{ nspname }] = await other(`SELECT nspname FROM pg_namespace WHERE left(nspname, ${VERIFY_SCHEMA_PREFIX.length}) = '${VERIFY_SCHEMA_PREFIX}'`);
    table = `"${nspname}"."${STOCK}"`;
  }, BOOT_TIMEOUT);

  afterAll(async () => {
    vi.unstubAllEnvs();
    await stack?.stop();
    const [first, ...rest] = connections;
    await first?.();
    await server(`DROP DATABASE IF EXISTS ${database} WITH (FORCE)`);
    for (const disconnect of rest) await disconnect();
  }, BOOT_TIMEOUT);

  const press = async (name: string) => {
    const [free, held] = await stack.seed(STOCK, [{ on_hand: 1 }, { on_hand: 1 }]);
    await other('BEGIN');
    try {
      await other(`SELECT 1 FROM ${table} WHERE id = '${held.id}' FOR UPDATE`);
      const start = Date.now();
      const answer = await stack.apiAs(token, 'POST', `/actions/${STOCK}/${name}`, { params: { free: free.id, held: held.id } });
      const took = Date.now() - start;
      const { error } = (await answer.json()) as { error?: { code?: string; message?: string } };
      // Nothing of the action is left on the server to be carried out once the row is free.
      const waiting = await server(`SELECT 1 FROM pg_stat_activity WHERE datname = '${database}' AND wait_event_type = 'Lock'`);
      return { status: answer.status, code: error?.code, message: error?.message, inTime: took < LIMIT_MS + 1_000, waiting: waiting.length, ids: [free.id, held.id] };
    } finally {
      await other('COMMIT');
    }
  };
  const onHand = async (ids: unknown[]) => Promise.all(ids.map(async (id) => Number((await stack.rows(STOCK, { id }))[0].on_hand)));

  it.each(['lra_in_transaction', 'lra_first_write', 'lra_through_a_hook'])('%s: a conflict in time, in plain words, and nothing stored', async (name) => {
    const { ids, ...answer } = await press(name);
    expect(answer).toEqual({
      status: 409,
      code: 'LOCK_CONFLICT',
      message: 'Somebody else is working on the same records. Nothing was saved. Please try again.',
      inTime: true,
      waiting: 0,
    });
    expect(await onHand(ids)).toEqual([1, 1]);
    expect(await stack.rows(DOC, {})).toEqual([]);
  }, BOOT_TIMEOUT);

  it('after a write of its own that is stored: the same code, and no word that nothing was saved', async () => {
    const { ids, ...answer } = await press('lra_after_a_write');
    expect(answer).toMatchObject({ status: 409, code: 'LOCK_CONFLICT', inTime: true, waiting: 0 });
    expect(answer.message).not.toContain('Nothing was saved');
    expect(await onHand(ids)).toEqual([7, 1]);
  }, BOOT_TIMEOUT);
});
