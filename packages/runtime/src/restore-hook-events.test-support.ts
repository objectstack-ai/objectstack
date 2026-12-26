// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#45882] The application both restore-hook suites boot: a real `ObjectQL` and
 * `SqlDriver`, the real `/data` routes, sandboxed bodies and in-process
 * handlers. How a request reaches the routes is the caller's: over a real HTTP
 * server in `restore-hook-events.integration.test.ts`, and in the process in
 * `hook-write-unit-real-driver-45882.integration.test.ts`, whose cells CI also
 * runs on a PostgreSQL server.
 */

import { expect } from 'vitest';
import { createMemoryI18n } from '@objectstack/core';
import { SqlDriver } from '@objectstack/driver-sql';
import { ObjectStackProtocolImplementation } from '@objectstack/metadata-protocol';
import { ObjectQL, bindHooksToEngine } from '@objectstack/objectql';
import { SysRecycleBin } from '@objectstack/platform-objects/system';
import { RestServer } from '@objectstack/rest';
import { HookSchema } from '@objectstack/spec/data';
import { hookBodyRunnerFactory } from './sandbox/body-runner.js';
import { QuickJSScriptRunner } from './sandbox/quickjs-runner.js';

export type Row = Record<string, any>;

export const READING = 'rhe_reading';
export const PEAK = 'rhe_peak';
export const ORDER = 'rhe_order';
export const LINE = 'rhe_line';
export const SYS = { context: { isSystem: true } } as const;
export const EN = 'A later reading is already lower than this one.';
export const ZH = '已有更晚的读数低于这个读数。';

const text = (name: string, extra: Row = {}) => ({ name, type: 'text', ...extra });
const number = (name: string) => ({ name, type: 'number' });
const OBJECTS: Row[] = [
  { name: READING, label: 'Reading', fields: { value: number('value'), checked: { name: 'checked', type: 'boolean' }, twice: { name: 'twice', type: 'formula', expression: 'record.value * 2', returnType: 'number' } } },
  { name: PEAK, label: 'Peak', fields: { reading_id: text('reading_id'), value: number('value') } },
  { name: ORDER, label: 'Order', fields: { title: text('title'), units: { name: 'units', type: 'summary', summaryOperations: { object: LINE, field: 'qty', function: 'sum', relationshipField: 'order_id' } } } },
  { name: LINE, label: 'Line', fields: { qty: number('qty'), order_id: { name: 'order_id', type: 'master_detail', reference: ORDER } } },
];

export type Config = ConstructorParameters<typeof SqlDriver>[0];
export const sqlite = () => ({ client: 'better-sqlite3', connection: { filename: ':memory:' }, useNullAsDefault: true }) as Config;
/** The rule of the card, in one body for both events. */
export const NEVER_DOWN = {
  name: 'never_down',
  object: READING,
  events: ['beforeInsert', 'beforeRestore'],
  refusals: { READING_GOES_DOWN: { message: EN, status: 409 } },
  source: `
    const lower = await ctx.api.object('${READING}').find({ where: { value: { $lt: ctx.input.value } } });
    const higher = await ctx.api.object('${READING}').find({ where: { value: { $gt: ctx.input.value } } });
    if (ctx.event === 'beforeInsert' ? higher.length > 0 : lower.length > 0) {
      const e = new Error('goes down'); e.code = 'READING_GOES_DOWN'; throw e;
    }`,
  capabilities: ['api.read'],
};

/** One request to the routes under `/api/v1/data`. */
export type Send = (method: string, path: string, body?: unknown, locale?: string) => Promise<{ status: number; body: Row }>;
/** Serve what `register` mounts; answers the way to send a request, and the way to stop. */
export type Serve = (register: (server: unknown) => void) => Promise<{ send: Send; close: () => Promise<unknown> | unknown }>;

export async function bootApp(serve: Serve, config: Config, side?: { objects: string[] }) {
  const logs: string[] = [];
  const logger = { debug() {}, info() {}, warn: (m: string) => void logs.push(m), error: (m: string) => void logs.push(m) };
  const ql = new ObjectQL({ logger } as never);
  const driver = new SqlDriver(config);
  ql.registerDriver(driver as never, true);
  if (side) ql.registerDriver(Object.defineProperty(new SqlDriver(sqlite()), 'name', { value: 'side' }) as never);
  await ql.init();
  const names = [...OBJECTS.map((o) => o.name as string), SysRecycleBin.name];
  if (config.client === 'pg') for (const name of names) await driver.execute(`drop table if exists ${name} cascade`);
  ql.registry.registerObject(SysRecycleBin as never, '@objectstack/platform-objects');
  for (const o of OBJECTS) {
    ql.registry.registerObject({ ...o, tenancy: { enabled: false }, ...(side?.objects.includes(o.name) ? { datasource: 'side' } : {}) } as never, 'com.rhe');
  }
  await ql.syncSchemas();
  const events: Row[] = [];
  ql.setRealtimeService({ publish: async (e: Row) => void events.push({ type: e.type, object: e.object, recordId: e.payload?.recordId }) } as never);

  const i18n = createMemoryI18n();
  i18n.loadTranslations('en', {} as never);
  i18n.loadTranslations('zh-CN', { hooks: { never_down: { refusals: { READING_GOES_DOWN: { message: ZH } } } } } as never);

  let bound = 0;
  /** Bind app hooks: `source` makes a sandboxed body, `handler` an in-process one. */
  const bind = (...hooks: Row[]) => {
    const bodyRunner = hookBodyRunnerFactory(new QuickJSScriptRunner(), { ql, appId: 'rhe', i18n: () => i18n as never, logger } as never);
    const parsed = hooks.map(({ source, capabilities, ...rest }) =>
      HookSchema.parse({ ...rest, ...(source ? { body: { language: 'js', source, capabilities: capabilities ?? ['api.read', 'api.write', 'log'] } } : {}) }));
    expect(bindHooksToEngine(ql, parsed as never, { packageId: `rhe${bound++}`, bodyRunner } as never).errors).toEqual([]);
  };

  const { send, close } = await serve((server) => {
    const rest = new RestServer(
      server as never, new ObjectStackProtocolImplementation(ql as never) as never, { api: { requireAuth: false } } as never,
      undefined, undefined, undefined, undefined, async () => ql,
    );
    // The administrator, with the locale the request asks for.
    (rest as any).resolveExecCtx = async (_env: unknown, req: any) => ({ userId: 'u_admin', tenantId: 'org_1', locale: req.headers?.['accept-language'] ?? 'en' });
    rest.registerRoutes();
  });
  const rows = async (object: string) => (await ql.find(object, SYS as never)) as Row[];
  const values = async (object = READING) => (await rows(object)).map((r) => Number(r.value)).sort((a, b) => a - b);
  const entries = () => rows(SysRecycleBin.name);
  /** Create through the route, and delete through it; the entry the delete left. */
  const dropped = async (object: string, id: string) => {
    expect((await send('DELETE', `${object}/${id}`)).status).toBe(200);
    return String((await entries()).find((e) => e.record_id === id)!.id);
  };
  const add = async (object: string, body: Row) => String((await send('POST', object, body)).body.id);
  const restore = (object: string, entry: string, locale?: string) => send('POST', `${object}/recycle-bin/${entry}/restore`, undefined, locale);
  const stop = async () => { await close(); await ql.destroy(); };
  return { ql, stop, bind, send, add, dropped, restore, rows, values, entries, events, logs };
}
