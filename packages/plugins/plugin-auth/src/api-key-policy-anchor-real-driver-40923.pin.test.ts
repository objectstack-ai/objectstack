// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#40923, follow-up of #40808 ruling b′] The API-key policy start date —
 * the anchor of the one-year grace for keys signed with no expiry and of the
 * inactivity clock for keys never used — over a REAL SQL driver.
 *
 * `api-key-policy-anchor-40808.pin.test.ts` drives the same composition over
 * a store double that models `sys_platform_setting`'s UNIQUE (`namespace`,
 * `key`) index. Here the index is the one the SQL driver builds from the
 * object's declaration, on a real SQLite file, so two arms that rested on
 * reading are measured:
 *
 *  1. Two replicas' FIRST boots racing: each replica is its own `ObjectQL`
 *     engine with its own `SqlDriver` connection to one database file, its own
 *     `SettingsService` and its own `AuthPlugin`. A barrier holds each
 *     replica's insert of the record until BOTH have read the table empty and
 *     reached their insert, so the two inserts really race and the database's
 *     unique index — not the order of the test — decides the winner. The
 *     second replica starts later, so the two carry different dates.
 *  2. The declared-date arm: a deployment that declares
 *     `apiKeyPolicyStartedAt` in its own configuration records nothing; the
 *     setting serves that date as its declared default and the manager runs
 *     on it, across a restart.
 */

import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
// The auth chain loads this lazily inside a handler; paid here, during collection,
// so no clocked case pays its first load (check:test-source-alias).
import '@objectstack/core/egress';
import { ObjectQL, assertEngineUpdateDispatch } from '@objectstack/objectql';
import { SqlDriver } from '@objectstack/driver-sql';
import { SysPlatformSetting, SysSetting } from '@objectstack/platform-objects/system';
import { SettingsService, builtinSettingsManifests } from '@objectstack/service-settings';
import type { SettingsEngine } from '@objectstack/service-settings';
import { AuthPlugin } from './auth-plugin.js';
import type { AuthManager } from './auth-manager.js';

const KEY = 'api_key_policy_started_at';
const RECORD_NS = 'internal:auth';
const authManifest = builtinSettingsManifests.find((m) => m.namespace === 'auth')!;
const ISO = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/;

const engines: ObjectQL[] = [];
const dirs: string[] = [];

afterEach(async () => {
  for (const e of engines.splice(0)) {
    try { await (e as unknown as { destroy?(): Promise<void> }).destroy?.(); } catch { /* noop */ }
  }
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
  vi.restoreAllMocks();
});

function databaseFile(): string {
  const dir = mkdtempSync(join(tmpdir(), 'os-40923-anchor-'));
  dirs.push(dir);
  return join(dir, 'anchor.sqlite');
}

/** One replica's engine: its own driver connection to the shared database file. */
async function bootEngine(filename: string): Promise<ObjectQL> {
  const engine = new ObjectQL();
  engines.push(engine);
  engine.registerDriver(
    new SqlDriver({ client: 'better-sqlite3', connection: { filename }, useNullAsDefault: true }),
    true,
  );
  await engine.init();
  engine.registry.registerObject(SysPlatformSetting as never, '@objectstack/service-settings');
  engine.registry.registerObject(SysSetting as never, '@objectstack/service-settings');
  await engine.syncSchemas();
  return engine;
}

/** Holds `parties` callers until all of them have arrived. */
function barrier(parties: number) {
  let arrived = 0;
  let open!: () => void;
  const opened = new Promise<void>((resolve) => { open = resolve; });
  return async () => {
    arrived += 1;
    if (arrived >= parties) open();
    await opened;
  };
}

interface InsertOutcome { value: unknown; error?: unknown }

/**
 * The settings adapter's shape over the real engine (find and insert passed
 * through, a composite-key update as `multi`), with an optional gate in front
 * of the record's insert. The gate only orders the calls; the real engine and
 * driver run every one of them.
 */
function settingsEngineOver(
  engine: ObjectQL,
  gate?: { wait: () => Promise<void>; outcomes: InsertOutcome[] },
): SettingsEngine {
  const eng = engine as any;
  return {
    async find(object, opts) {
      return eng.find(object, opts);
    },
    async insert(object, data, opts) {
      const isRecord = object === 'sys_platform_setting' && data.namespace === RECORD_NS;
      if (!gate || !isRecord) return eng.insert(object, data, opts);
      await gate.wait();
      try {
        const row = await eng.insert(object, data, opts);
        gate.outcomes.push({ value: data.value });
        return row;
      } catch (error) {
        gate.outcomes.push({ value: data.value, error });
        throw error;
      }
    },
    async update(object, opts) {
      const { where, data, context } = opts as {
        where: Record<string, unknown>; data: Record<string, unknown>; context?: Record<string, unknown>;
      };
      const options = { where, multi: true, ...(context ? { context } : {}) };
      assertEngineUpdateDispatch(data, options);
      return eng.update(object, data, options);
    },
  };
}

interface Replica { svc: SettingsService; manager: AuthManager; logger: Record<string, ReturnType<typeof vi.fn>> }

async function bootReplica(engine: SettingsEngine, options: Record<string, unknown> = {}): Promise<Replica> {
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
  const plugin = new AuthPlugin({
    secret: 'test-secret-at-least-32-chars-long',
    baseUrl: 'http://localhost:3000',
    ...options,
  } as never);
  await plugin.init(ctx);
  const manager = ctx.registerService.mock.calls.find(([name]: [string]) => name === 'auth')?.[1] as AuthManager;
  await plugin.start(ctx);
  for (const h of handlers.get('kernel:ready') ?? []) await h();
  for (const h of handlers.get('kernel:bootstrapped') ?? []) await h();
  return { svc, manager, logger };
}

const startedAt = (r: Replica) => r.manager.resolveApiKeyLifecyclePolicy().startedAt;

async function anchorRows(engine: ObjectQL) {
  const rows = await (engine as any).find('sys_platform_setting', {
    where: { key: KEY },
    context: { isSystem: true },
  }) as Array<Record<string, unknown>>;
  return {
    records: rows.filter((r) => r.namespace === RECORD_NS),
    globalRows: rows.filter((r) => r.namespace === 'auth'),
  };
}

describe('#40923 the API-key policy anchor over a real SQL driver', () => {
  it('two replicas\' first boots race: the unique index lets ONE date in, and both run on it', async () => {
    const file = databaseFile();
    const engineA = await bootEngine(file);
    const engineB = await bootEngine(file);
    const gate = { wait: barrier(2), outcomes: [] as InsertOutcome[] };

    const bootA = bootReplica(settingsEngineOver(engineA, gate));
    // B starts later, so its first boot carries a later date than A's.
    await new Promise((resolve) => setTimeout(resolve, 10));
    const bootB = bootReplica(settingsEngineOver(engineB, gate));
    const [a, b] = await Promise.all([bootA, bootB]);

    // Both replicas reached the insert (the barrier opened only then) with
    // their own, different dates; the database took one and refused the other.
    expect(gate.outcomes).toHaveLength(2);
    const attempted = gate.outcomes.map((o) => o.value);
    expect(new Set(attempted).size).toBe(2);
    const refused = gate.outcomes.filter((o) => o.error !== undefined);
    expect(refused).toHaveLength(1);
    const winner = gate.outcomes.find((o) => o.error === undefined)!.value as string;
    expect(winner).toMatch(ISO);

    // One row, read back through each replica's own connection.
    for (const engine of [engineA, engineB]) {
      const { records, globalRows } = await anchorRows(engine);
      expect(records.map((r) => r.value)).toEqual([winner]);
      expect(globalRows).toEqual([]);
    }

    // The losing replica answers the winner's date, not its own.
    expect(startedAt(a)).toBe(winner);
    expect(startedAt(b)).toBe(winner);
    expect(await a.svc.get('auth', KEY, {})).toMatchObject({ source: 'default', value: winner });
    expect(await b.svc.get('auth', KEY, {})).toMatchObject({ source: 'default', value: winner });
    expect(a.logger.error).not.toHaveBeenCalled();
    expect(b.logger.error).not.toHaveBeenCalled();
  });

  it('a declared date is the anchor: nothing is recorded, the setting serves it, the manager runs on it', async () => {
    const declared = '2025-06-01T00:00:00.000Z';
    const file = databaseFile();
    const engine = await bootEngine(file);
    const r = await bootReplica(settingsEngineOver(engine), { apiKeyPolicyStartedAt: declared });

    expect(r.logger.error).not.toHaveBeenCalled();
    expect(await anchorRows(engine)).toEqual({ records: [], globalRows: [] });
    expect(await r.svc.get('auth', KEY, {})).toMatchObject({ source: 'default', value: declared });
    expect(startedAt(r)).toBe(declared);

    // A restart over the same database keeps the declared date and still records nothing.
    const restarted = await bootReplica(settingsEngineOver(await bootEngine(file)), { apiKeyPolicyStartedAt: declared });
    expect(startedAt(restarted)).toBe(declared);
    expect(await restarted.svc.get('auth', KEY, {})).toMatchObject({ source: 'default', value: declared });
    expect(await anchorRows(engine)).toEqual({ records: [], globalRows: [] });
  });
});
