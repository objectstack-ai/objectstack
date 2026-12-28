// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#40808, ruling b′ (maintainer, 2026-12-11, record 7618416629)] The API-key
 * policy start date — the anchor of the one-year grace for keys signed with
 * no expiry and of the inactivity clock for keys never used — is recorded
 * once in an internal settings record and served as the setting's declared
 * default, not written onto the setting's global rung.
 *
 * Before: the first boot wrote `auth.api_key_policy_started_at` onto the
 * global rung, so a fresh install's Setup page badged it "modified"; and a
 * Reset deleted the date, so the next boot recorded a new one and every older
 * key's grace and inactivity dates moved.
 *
 * The composition: the real `AuthPlugin` bound to a real `SettingsService`
 * carrying the shipped auth manifest, over one in-memory store that holds
 * `sys_platform_setting`'s UNIQUE (`namespace`, `key`) index. Two services on
 * the same store are two replicas (or a restart). Every store call awaits, so
 * two boots interleave the way two processes' do.
 */

import { afterEach, describe, expect, it, vi } from 'vitest';
import { assertEngineUpdateDispatch } from '@objectstack/objectql';
// The auth chain loads this lazily inside a handler; paid here, during collection,
// so no clocked case pays its first load (check:test-source-alias).
import '@objectstack/core/egress';
import { SettingsService, builtinSettingsManifests } from '@objectstack/service-settings';
import type { SettingsEngine } from '@objectstack/service-settings';
import { AuthPlugin } from './auth-plugin.js';
import type { AuthManager } from './auth-manager.js';

const KEY = 'api_key_policy_started_at';
const authManifest = builtinSettingsManifests.find((m) => m.namespace === 'auth')!;

type Row = Record<string, unknown>;

function sharedStore() {
  const tables = new Map<string, Row[]>();
  const table = (name: string) => {
    let rows = tables.get(name);
    if (!rows) tables.set(name, (rows = []));
    return rows;
  };
  // Plain field equality only: a combinator (`$or`, `$and`, …) is refused, never read as a field.
  const matches = (row: Row, where: Record<string, unknown> = {}) =>
    Object.entries(where).every(([k, v]) => {
      if (k.startsWith('$')) throw new Error(`test store: where combinator '${k}' is not implemented`);
      return (row[k] ?? null) === (v ?? null);
    });
  let seq = 0;
  const engine: SettingsEngine = {
    async find(object, opts) {
      await Promise.resolve();
      const rows = table(object).filter((r) => matches(r, opts.where));
      const page = typeof opts?.limit === 'number' ? rows.slice(0, opts.limit) : rows;
      return page.map((r) => ({ ...r }));
    },
    async insert(object, data) {
      await Promise.resolve();
      if (object === 'sys_platform_setting'
        && table(object).some((r) => r.namespace === data.namespace && r.key === data.key)) {
        throw new Error('UNIQUE constraint failed: sys_platform_setting.namespace, sys_platform_setting.key');
      }
      const row = { id: `row_${++seq}`, ...data };
      table(object).push(row);
      return { ...row };
    },
    async update(object, opts) {
      // The settings adapter's contract: a `where`-scoped update (`multi: true`),
      // judged by the same predicate the real engine applies.
      assertEngineUpdateDispatch(opts.data, { where: opts.where, multi: true });
      await Promise.resolve();
      for (const r of table(object)) if (matches(r, opts.where)) Object.assign(r, opts.data);
      return {};
    },
  };
  const globalRow = () => table('sys_platform_setting').find((r) => r.namespace === 'auth' && r.key === KEY);
  const records = () => table('sys_platform_setting').filter((r) => r.namespace === 'internal:auth' && r.key === KEY);
  return { engine, table, globalRow, records };
}

interface Replica { svc: SettingsService; manager: AuthManager; logger: Record<string, ReturnType<typeof vi.fn>> }

async function bootReplica(engine: SettingsEngine): Promise<Replica> {
  const svc = new SettingsService({ engine, env: {} });
  svc.registerManifest(authManifest);
  const handlers = new Map<string, Array<() => Promise<void>>>();
  const logger = { info: vi.fn(), error: vi.fn(), warn: vi.fn(), debug: vi.fn() };
  const ctx: any = {
    registerService: vi.fn(),
    getService: vi.fn((name: string) => {
      if (name === 'manifest') return { register: vi.fn() };
      if (name === 'settings') return svc;
      return undefined;
    }),
    getServices: vi.fn(() => new Map()),
    hook: vi.fn((name: string, handler: () => Promise<void>) => {
      // In place, as the kernel keeps it: a handler registered during the dispatch still runs in it.
      if (!handlers.has(name)) handlers.set(name, []);
      handlers.get(name)!.push(handler);
    }),
    trigger: vi.fn(),
    logger,
    getKernel: vi.fn(),
  };
  const plugin = new AuthPlugin({ secret: 'test-secret-at-least-32-chars-long', baseUrl: 'http://localhost:3000' });
  await plugin.init(ctx);
  const manager = ctx.registerService.mock.calls.find(([name]: [string]) => name === 'auth')?.[1] as AuthManager;
  await plugin.start(ctx);
  for (const h of handlers.get('kernel:ready') ?? []) await h();
  for (const h of handlers.get('kernel:bootstrapped') ?? []) await h();
  return { svc, manager, logger };
}

const startedAt = (r: Replica) => r.manager.resolveApiKeyLifecyclePolicy().startedAt;
const ISO = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/;

afterEach(() => {
  vi.restoreAllMocks();
});

describe('#40808 the API-key policy start date is the setting\'s declared default', () => {
  it('a fresh install writes no global row and reads source default: Setup shows no "modified"', async () => {
    const store = sharedStore();
    const r = await bootReplica(store.engine);
    expect(r.logger.error).not.toHaveBeenCalled();
    expect(store.globalRow()).toBeUndefined();
    expect(store.records()).toHaveLength(1);
    const anchor = store.records()[0]!.value as string;
    expect(anchor).toMatch(ISO);

    const resolved = await r.svc.get('auth', KEY, {});
    expect(resolved).toMatchObject({ source: 'default', value: anchor });
    // The page's payload: no rung of the cascade holds this key, so the console's
    // badge (an effective entry on the page's write scope) has nothing to mark.
    const payload = await r.svc.getNamespace('auth', {});
    expect(payload.values[KEY]).toMatchObject({ source: 'default', value: anchor });
    expect(startedAt(r)).toBe(anchor);
  });

  it('a restart keeps the recorded date', async () => {
    const store = sharedStore();
    const first = await bootReplica(store.engine);
    const anchor = startedAt(first);
    await new Promise((resolve) => setTimeout(resolve, 5));
    const second = await bootReplica(store.engine);
    expect(startedAt(second)).toBe(anchor);
    expect((await second.svc.get('auth', KEY, {})).value).toBe(anchor);
    expect(store.records()).toHaveLength(1);
    expect(store.globalRow()).toBeUndefined();
  });

  it('two replicas booting together record ONE date, and both run on it', async () => {
    const store = sharedStore();
    const [a, b] = await Promise.all([bootReplica(store.engine), bootReplica(store.engine)]);
    expect(store.records()).toHaveLength(1);
    const anchor = store.records()[0]!.value as string;
    expect(startedAt(a)).toBe(anchor);
    expect(startedAt(b)).toBe(anchor);
    expect((await a.svc.get('auth', KEY, {})).value).toBe(anchor);
    expect((await b.svc.get('auth', KEY, {})).value).toBe(anchor);
    expect(a.logger.error).not.toHaveBeenCalled();
    expect(b.logger.error).not.toHaveBeenCalled();
  });

  it('an operator\'s saved date wins and reads as modified (source global)', async () => {
    const store = sharedStore();
    const r = await bootReplica(store.engine);
    await r.svc.set('auth', KEY, '2026-01-15T00:00:00Z', {});
    expect(await r.svc.get('auth', KEY, {})).toMatchObject({ source: 'global', value: '2026-01-15T00:00:00Z' });
    await vi.waitFor(() => expect(startedAt(r)).toBe('2026-01-15T00:00:00.000Z'));
  });

  it('Reset returns to the recorded date, not a new one, and a restart keeps it', async () => {
    const store = sharedStore();
    const r = await bootReplica(store.engine);
    const anchor = startedAt(r);
    await r.svc.set('auth', KEY, '2026-01-15T00:00:00Z', {});
    await vi.waitFor(() => expect(startedAt(r)).toBe('2026-01-15T00:00:00.000Z'));

    await r.svc.set('auth', KEY, null, {});
    expect(await r.svc.get('auth', KEY, {})).toMatchObject({ source: 'default', value: anchor });
    await vi.waitFor(() => expect(startedAt(r)).toBe(anchor));

    await new Promise((resolve) => setTimeout(resolve, 5));
    const restarted = await bootReplica(store.engine);
    expect(startedAt(restarted)).toBe(anchor);
    expect(store.records()).toHaveLength(1);
  });

  it('an existing install keeps its global row untouched, and that date becomes the anchor', async () => {
    const store = sharedStore();
    const earlier = '2026-10-14T08:30:00.000Z';
    store.table('sys_platform_setting').push({
      id: 'row_legacy', namespace: 'auth', key: KEY, value: earlier,
      value_enc: null, encrypted: false, updated_by: null, updated_at: '2026-10-14T08:30:00.000Z',
    });
    const before = { ...store.globalRow()! };
    const r = await bootReplica(store.engine);
    expect(store.globalRow()).toEqual(before);
    expect(store.records().map((row) => row.value)).toEqual([earlier]);
    expect(startedAt(r)).toBe(earlier);
    // The badge stays on such an install (the row is a stored value); a Reset
    // now returns to the same date instead of letting the next boot pick a new one.
    await r.svc.set('auth', KEY, null, {});
    expect(await r.svc.get('auth', KEY, {})).toMatchObject({ source: 'default', value: earlier });
    await vi.waitFor(() => expect(startedAt(r)).toBe(earlier));
  });
});
