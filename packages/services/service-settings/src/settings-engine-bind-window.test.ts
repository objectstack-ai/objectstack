// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The pre-bind window — **a write that answers "resolved" while nothing
 * reaches `sys_setting`.**
 *
 * ## The defect
 *
 * `SettingsService.upsertRow` picks its store on `if (this.engine)`, and the
 * engine used to be bound in exactly one place: `SettingsServicePlugin` registers
 * a `kernel:ready` hook from its `start()` and calls `bindEngine` inside it.
 * `kernel:ready` handlers run in REGISTRATION order (`hooks.get(name).push(…)`
 * in `packages/core/src/kernel-base.ts`, dispatched in array order), and every
 * plugin's `init()` runs before any plugin's `start()`. So every `kernel:ready`
 * hook registered from an `init()` fires BEFORE the engine is bound — and a
 * `set()` from there landed in the in-process `memory` array, re-resolved off
 * that same array, and handed the caller a fully resolved value while
 * `sys_setting` received nothing.
 *
 * Nothing said so at any level. The write did not fail; it succeeded against
 * the wrong store. Both audit ledgers were silent for the same reason (`audit`
 * and `auditWriter` bind on the same `bindEngine` call), so the usual evidence
 * that a settings write happened was absent too.
 *
 * The population is ordinarily occupied, not hypothetical:
 * `assembleMetadataProtocol` registers the three platform migrations'
 * `kernel:ready` hook from `ObjectQLPlugin.init()`
 * (`packages/objectql/src/plugin.ts` `init = async` →
 * `packages/metadata-protocol/src/plugin.ts`).
 *
 * ## Reads open first (#45050)
 *
 * The plugin now lets READS through to the engine from its `start()`, because a
 * hook on a row an app seeds in its own `start()` reads the time zone. WRITES
 * open where they always did, in that `kernel:ready` hook. So "the engine is
 * bound" no longer means "a write is accepted", and case 1b pins the refusal at
 * the two positions where the engine is bound and the hook has not run.
 *
 * ## What the fix is, and what it deliberately is NOT
 *
 * A write in the window now raises `SettingsEngineNotBoundError`
 * (`SETTINGS_ENGINE_NOT_BOUND`, 503) naming `kernel:bootstrapped` as the
 * earliest safe phase. The refusal is scoped to a DECLARED, pending bind —
 * `SettingsServiceOptions.engineBindPending`, which only
 * `SettingsServicePlugin` sets and which both branches of its `kernel:ready`
 * hook clear. Every other engine-less reading of the in-memory fallback ("unit
 * tests, bootstrap, control-plane mock", and the lean kernel the plugin's
 * OPTIONAL `objectql` dependency exists for) is untouched — cases 4 and 5 are
 * that assertion, and they are the reason this change alters nothing a
 * non-window caller observes.
 *
 * ## The direction each case pins
 *
 * The load-bearing assertion is the REFUSAL, not the empty table: on the
 * silent-accept behaviour this replaces, `sys_setting` was empty after the
 * in-window write too. A case asserting only "no row landed" would have passed
 * against the defect. Case 1 therefore records the write's OUTCOME as a
 * string — `resolved:…` on the old behaviour, `threw:SETTINGS_ENGINE_NOT_BOUND:503`
 * on the new one — and asserts the second.
 */

import { afterEach, describe, expect, it, vi } from 'vitest';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomBytes } from 'node:crypto';
import { LiteKernel, ObjectKernel } from '@objectstack/core';
import type { Plugin, PluginContext } from '@objectstack/core';
import { ObjectQL } from '@objectstack/objectql';
import { SysPlatformSetting, SysPlatformSettingAudit, SysSecret, SysSetting, SysSettingAudit } from '@objectstack/platform-objects/system';
import type { SettingsManifest } from '@objectstack/spec/system';
import { SettingsService } from './settings-service.js';
import { SettingsServicePlugin, wrapEngineAsSettingsEngine } from './settings-service-plugin.js';
import { SettingsEngineNotBoundError } from './settings-service.types.js';
import {
  DataKeyOpensNothingError,
  KEY_FILE_CANDIDATE_CHANNEL_ENV,
  KEY_FILE_CHANNEL_ENV,
  LocalCryptoProvider,
} from './local-crypto-provider.js';

const OWNER_PACKAGE = 'com.objectstack.test.settings-engine-bind-window';

/** One plain global key. The window is about WHEN a write lands, not what. */
const probeManifest: SettingsManifest = {
  namespace: 'receipt_probe',
  version: 1,
  label: 'Receipt probe',
  scope: 'global',
  specifiers: [
    { type: 'text', key: 'last_run', label: 'Last run', required: false, default: 'never' },
  ],
};

// ---------------------------------------------------------------------------
// A driver over plain Maps — enough of `IDataDriver` for the settings write
// path. Same shape as `settings-secret-rotation.test.ts`'s, and for the same
// reason: the real `ObjectQL` sits on top of it, so what these cases measure is
// the real engine's row state rather than a fake's bookkeeping.
// ---------------------------------------------------------------------------

function makeMemoryDriver() {
  const store = new Map<string, Map<string, Record<string, unknown>>>();
  let nextId = 0;
  const copy = (r: Record<string, unknown>) => ({ ...r });
  const rowsOf = (object: string) => {
    let s = store.get(object);
    if (!s) { s = new Map(); store.set(object, s); }
    return s;
  };
  const matches = (row: Record<string, unknown>, where: any): boolean => {
    if (!where || typeof where !== 'object') return true;
    return Object.entries(where).every(([k, v]) => {
      // `$or` is the one combinator the settings reads emit (ADR-0131 D7: every
      // `sys_setting` read names its rungs); anything else still refuses.
      if (k === '$or') return (v as any[]).some((b) => matches(row, b));
      if (k.startsWith('$')) throw new Error(`fake driver: unsupported operator ${k}`);
      return (row[k] ?? null) === (v ?? null);
    });
  };
  const driver: any = {
    name: 'memory', version: '0.0.0', supports: {} as any,
    async connect() {}, async disconnect() {}, async checkHealth() { return true; },
    async execute() { return null; },
    async find(o: string, ast: any) {
      return [...rowsOf(o).values()].filter((r) => matches(r, ast?.where)).map(copy);
    },
    async findOne(o: string, ast: any) {
      for (const r of rowsOf(o).values()) if (matches(r, ast?.where)) return copy(r);
      return null;
    },
    async create(o: string, data: Record<string, unknown>) {
      nextId += 1;
      const id = (data.id as string) ?? `row_${nextId}`;
      const row = { ...data, id };
      rowsOf(o).set(id, row);
      return copy(row);
    },
    async update(o: string, id: string, data: Record<string, unknown>) {
      const s = rowsOf(o);
      const cur = s.get(id);
      if (!cur) return null;
      const next = { ...cur, ...data, id };
      s.set(id, next);
      return copy(next);
    },
    async upsert(o: string, data: Record<string, unknown>) {
      const id = data.id as string | undefined;
      return id && rowsOf(o).has(id) ? this.update(o, id, data) : this.create(o, data);
    },
    async delete(o: string, id: string) { return rowsOf(o).delete(id); },
    async count(o: string, ast: any) { return (await this.find(o, ast)).length; },
    async bulkCreate(o: string, rows: Record<string, unknown>[]) {
      return Promise.all(rows.map((r) => this.create(o, r)));
    },
    async bulkUpdate() { return []; },
    async bulkDelete() {},
    async updateMany(o: string, ast: any, data: Record<string, unknown>) {
      const rows = await this.find(o, ast);
      const s = rowsOf(o);
      for (const r of rows) s.set(r.id as string, { ...s.get(r.id as string), ...data, id: r.id });
      return rows.length;
    },
    async deleteMany(o: string, ast: any) {
      const rows = await this.find(o, ast);
      for (const r of rows) rowsOf(o).delete(r.id as string);
      return rows.length;
    },
    async syncSchema() {}, async dropTable() {},
    async beginTransaction() { return { commit: async () => {}, rollback: async () => {} }; },
    async commit() {}, async rollback() {},
  };
  return { driver, rowsOf };
}

/**
 * Stands in for `ObjectQLPlugin` in the one respect this file is about: it
 * publishes the `objectql` service from `init()`, which is where the real one
 * publishes it too (`providesServices` + `init = async` in
 * `packages/objectql/src/plugin.ts`).
 */
class EnginePlugin implements Plugin {
  name = 'com.objectstack.engine.objectql';
  version = '0.0.0';
  type = 'standard' as const;
  providesServices = ['objectql'];
  constructor(private readonly engine: ObjectQL) {}
  init = async (ctx: PluginContext) => {
    ctx.registerService('objectql', this.engine);
  };
}

/** What one in-window attempt observed. Strings, so the two behaviours are
 *  distinguishable in a single assertion rather than by absence. */
interface WindowObservation {
  serviceResolvable?: boolean;
  engineBound?: boolean;
  /** `resolved:<json>` (the defect) or `threw:<code>:<status>` (the fix). */
  write?: string;
  /** `resolved:<json>` — reads are deliberately NOT gated. */
  read?: string;
}

/**
 * Where the attempt is made: the `start()` of a plugin that starts ahead of the
 * settings plugin, the `start()` of one ordered after it, or a `kernel:ready`
 * hook registered from `init()`.
 */
type AttemptAt = 'start-before' | 'start-after' | 'ready-from-init';

/** A plugin that writes AND reads a setting at one of those moments. */
class EarlyWriterPlugin implements Plugin {
  name = 'com.objectstack.test.early-writer';
  version = '0.0.0';
  type = 'standard' as const;
  readonly observed: WindowObservation = {};
  optionalDependencies?: string[];
  constructor(private readonly at: AttemptAt = 'start-before') {
    if (at === 'start-after') this.optionalDependencies = ['com.objectstack.service.settings'];
  }
  init = async (ctx: PluginContext) => {
    if (this.at === 'ready-from-init') ctx.hook('kernel:ready', () => this.attempt(ctx));
  };
  start = async (ctx: PluginContext) => {
    if (this.at !== 'ready-from-init') await this.attempt(ctx);
  };
  private async attempt(ctx: PluginContext): Promise<void> {
    let svc: SettingsService | undefined;
    try { svc = ctx.getService<SettingsService>('settings'); } catch { /* not registered */ }
    this.observed.serviceResolvable = Boolean(svc);
    // Reaching into the private field on purpose: "was the engine bound at
    // this instant" is the fact the whole window is defined by, and there is
    // no public spelling of it.
    this.observed.engineBound = Boolean((svc as unknown as { engine?: unknown })?.engine);
    if (!svc) return;
    svc.registerManifest(probeManifest);
    try {
      const r = await svc.set('receipt_probe', 'last_run', 'written-early');
      this.observed.write = `resolved:${JSON.stringify(r.value)}`;
    } catch (e: unknown) {
      const err = e as { code?: string; status?: number };
      this.observed.write = `threw:${err?.code}:${err?.status}`;
    }
    try {
      const r = await svc.get<string>('receipt_probe', 'last_run');
      this.observed.read = `resolved:${JSON.stringify(r.value)}`;
    } catch (e: unknown) {
      const err = e as { code?: string; status?: number };
      this.observed.read = `threw:${err?.code}:${err?.status}`;
    }
  }
}

/**
 * A real kernel booting the real plugin, with the probe above registered
 * alongside. `withEngine: false` boots the lean kernel the plugin's OPTIONAL
 * `objectql` dependency exists for.
 */
async function bootKernel(opts: {
  withEngine?: boolean;
  writeAt?: AttemptAt;
  /** The value a previous boot stored for the probe key. */
  stored?: string;
  /** `false` withholds `kernel:ready` and the two phases after it. */
  bootPhaseHooks?: boolean;
} = {}) {
  const withEngine = opts.withEngine !== false;
  const { driver, rowsOf } = makeMemoryDriver();
  const engine = new ObjectQL();
  engine.registerDriver(driver, true);
  await engine.init();
  // [#21516] The settings service writes its audit row through
  // `sys_setting_audit` (or, for the global rung, `sys_platform_setting_audit`
  // — ADR-0131 D7, Q4 A); the engine refuses a name its registry does not hold,
  // so the harness registers them beside the two it already did, as a boot does.
  for (const o of [SysSetting, SysPlatformSetting, SysSecret, SysSettingAudit, SysPlatformSettingAudit]) {
    engine.registry.registerObject(o as any, OWNER_PACKAGE);
  }

  if (opts.stored !== undefined) {
    rowsOf('sys_platform_setting').set('stored', {
      id: 'stored', namespace: 'receipt_probe', key: 'last_run', value: opts.stored,
    });
  }

  const probe = new EarlyWriterPlugin(opts.writeAt);
  const kernel = opts.bootPhaseHooks === false
    ? new ObjectKernel({ logger: { level: 'error' }, gracefulShutdown: false, skipSystemValidation: true, bootPhaseHooks: false })
    : new LiteKernel({ logger: { level: 'error' } as never });
  if (withEngine) await kernel.use(new EnginePlugin(engine));
  // `manifests: []` + `actionHandlers: {}` — the shipped bundles are irrelevant
  // here and registering an action against an unregistered namespace throws in
  // `init()`.
  // The probe is mounted first, so without an ordering edge it starts first.
  await kernel.use(probe);
  await kernel.use(new SettingsServicePlugin({ registerRoutes: false, manifests: [], actionHandlers: {} }));
  await kernel.bootstrap();

  const svc = kernel.getService<SettingsService>('settings');
  return {
    kernel, engine, svc, probe, rowsOf,
    // The probe manifests are `scope: 'global'`, so their rows are the global
    // rung's: `sys_platform_setting`, and its trail `sys_platform_setting_audit`
    // (ADR-0131 D7; ruling record 6257510973, Q4 A).
    settingRows: () => [...rowsOf('sys_platform_setting').values()],
    auditRows: () => [...rowsOf('sys_platform_setting_audit').values()],
  };
}

// ---------------------------------------------------------------------------
// 1. The window refuses — loudly
// ---------------------------------------------------------------------------

describe('the pre-bind window refuses a write instead of resolving it', () => {
  it('the `start()` of a plugin ordered ahead of the settings plugin is inside the window, and its write is refused', async () => {
    const { probe, settingRows, auditRows } = await bootKernel();

    // The window, measured: the service is already reachable, the engine is not
    // yet bound. Both halves matter — a service that were NOT resolvable would
    // not be a silent-loss window, just a missing dependency.
    expect(probe.observed.serviceResolvable).toBe(true);
    expect(probe.observed.engineBound).toBe(false);

    // THE DIRECTION PIN. On the silent-accept behaviour this replaces the same
    // probe recorded `resolved:"written-early"` — measured on
    // `origin/main` before the fix, alongside the identical empty table below.
    // So the table being empty is NOT what this case tests; the refusal is.
    expect(probe.observed.write).toBe('threw:SETTINGS_ENGINE_NOT_BOUND:503');

    // ADR-0112: `code` AND `status`, never one alone — asserted here on the
    // class rather than off a wire envelope, because no HTTP door can reach
    // this error (the window closes at `kernel:ready`; sockets open at
    // `kernel:listening`).
    const err = new SettingsEngineNotBoundError('receipt_probe', ['last_run']);
    expect(err.code).toBe('SETTINGS_ENGINE_NOT_BOUND');
    expect(err.status).toBe(503);
    // The refusal has to tell the caller what to do instead, or it is just a
    // different way to lose the write.
    expect(err.message).toContain('kernel:bootstrapped');

    // And nothing was written anywhere — no row, and no audit row either.
    expect(settingRows()).toEqual([]);
    expect(auditRows()).toEqual([]);
  });

  it.each<AttemptAt>(['start-after', 'ready-from-init'])(
    '1b. reads are open and writes are not (%s): the read is the stored value, the write is refused',
    async (writeAt) => {
      const { probe, settingRows, auditRows } = await bootKernel({ writeAt, stored: 'stored-before' });
      expect(probe.observed.engineBound).toBe(true);
      expect(probe.observed.write).toBe('threw:SETTINGS_ENGINE_NOT_BOUND:503');
      expect(probe.observed.read).toBe('resolved:"stored-before"');
      expect(settingRows()).toMatchObject([{ value: 'stored-before' }]);
      expect(auditRows()).toEqual([]);
    },
  );

  it('1c. a kernel that withholds the boot hooks answers stored values and goes on refusing writes', async () => {
    const { svc, probe, settingRows } = await bootKernel({
      writeAt: 'start-after', stored: 'stored-before', bootPhaseHooks: false,
    });
    expect(probe.observed.read).toBe('resolved:"stored-before"');
    expect((await svc.get<string>('receipt_probe', 'last_run')).value).toBe('stored-before');
    await expect(svc.set('receipt_probe', 'last_run', 'later')).rejects.toMatchObject({
      code: 'SETTINGS_ENGINE_NOT_BOUND',
      status: 503,
    });
    expect(settingRows()).toMatchObject([{ value: 'stored-before' }]);
  });

  it('reads in the window are NOT gated — the ordinary startup sequence still works', async () => {
    const { probe } = await bootKernel();
    // The property under test: the read RESOLVED rather than raising. Refusing
    // reads too would turn a correct, ordinary boot-time read into an error,
    // which is a regression dressed as a fix.
    expect(probe.observed.read).toMatch(/^resolved:/);
    // And the value is the manifest DEFAULT. This half is deliberately coupled
    // to the refusal in the same `start()`, and it is a second silent-loss witness:
    // on the behaviour this replaces the write above landed in the memory
    // fallback, so this read answered `resolved:"written-early"` —
    // the phantom value, read straight back out of the store that no longer
    // exists after restart. Measured: neutering the guard turns this assertion
    // red with exactly that string.
    expect(probe.observed.read).toBe('resolved:"never"');
  });
});

// ---------------------------------------------------------------------------
// 2. The window ENDS at bind — non-window callers are unchanged
// ---------------------------------------------------------------------------

describe('after bind, writes behave exactly as before', () => {
  it('the identical write lands a real settings row (in `sys_platform_setting`, the global rung) and a real audit row', async () => {
    const { svc, settingRows, auditRows } = await bootKernel();

    svc.registerManifest(probeManifest);
    const resolved = await svc.set('receipt_probe', 'last_run', 'written-after-boot');
    expect(resolved.value).toBe('written-after-boot');

    const rows = settingRows();
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      namespace: 'receipt_probe',
      key: 'last_run',
      value: 'written-after-boot',
    });
    // The global rung's store has no `scope` or `user_id` column to write.
    expect(rows[0]).not.toHaveProperty('scope');
    expect(rows[0]).not.toHaveProperty('user_id');
    expect(auditRows()).toHaveLength(1);
  });
});

// ---------------------------------------------------------------------------
// 3. Clause-② pins — the two engine-less populations that are NOT the window
// ---------------------------------------------------------------------------

describe('engine-less callers outside the window observe nothing new', () => {
  it('a directly constructed SettingsService still resolves writes into the memory fallback', async () => {
    // "unit tests, bootstrap, control-plane mock" — the documented second
    // reading of the in-memory fallback. It declares no pending bind, so the
    // guard never arms and this is byte-for-byte the pre-fix behaviour.
    const svc = new SettingsService({ env: {} });
    svc.registerManifest(probeManifest);

    const resolved = await svc.set('receipt_probe', 'last_run', 'memory-is-the-store');
    expect(resolved.value).toBe('memory-is-the-store');
    expect((await svc.get<string>('receipt_probe', 'last_run')).value).toBe('memory-is-the-store');
  });

  it('a kernel with NO objectql settles the window and keeps its deliberate degradation', async () => {
    // The plugin declares `objectql` an OPTIONAL dependency and degrades on
    // purpose when it is absent. On such a kernel the answer to "is an engine
    // coming?" is legitimately NO, and it becomes knowable exactly once — in
    // the plugin's own `kernel:ready` hook. From there on writes resolve again.
    const { svc, probe } = await bootKernel({ withEngine: false });

    // Inside the window the answer is not yet known, so the write is still
    // refused — the guard is temporal, not a judgement about this kernel.
    expect(probe.observed.write).toBe('threw:SETTINGS_ENGINE_NOT_BOUND:503');

    svc.registerManifest(probeManifest);
    const resolved = await svc.set('receipt_probe', 'last_run', 'lean-kernel');
    expect(resolved.value).toBe('lean-kernel');
    expect((await svc.get<string>('receipt_probe', 'last_run')).value).toBe('lean-kernel');
  });

  it('`bindEngine` closes a declared window even without the plugin', async () => {
    const { driver } = makeMemoryDriver();
    const engine = new ObjectQL();
    engine.registerDriver(driver, true);
    await engine.init();
    // [#21516] The settings service writes its audit row through
    // `sys_setting_audit` (or, for the global rung, `sys_platform_setting_audit`
    // — ADR-0131 D7, Q4 A); the engine refuses a name its registry does not hold,
    // so the harness registers them beside the two it already did, as a boot does.
    for (const o of [SysSetting, SysPlatformSetting, SysSecret, SysSettingAudit, SysPlatformSettingAudit]) {
      engine.registry.registerObject(o as any, OWNER_PACKAGE);
    }

    const svc = new SettingsService({ env: {}, engineBindPending: true });
    svc.registerManifest(probeManifest);

    await expect(svc.set('receipt_probe', 'last_run', 'too-early')).rejects.toMatchObject({
      code: 'SETTINGS_ENGINE_NOT_BOUND',
      status: 503,
    });

    svc.bindEngine(wrapEngineAsSettingsEngine(engine as never));
    const resolved = await svc.set('receipt_probe', 'last_run', 'now-fine');
    expect(resolved.value).toBe('now-fine');
  });
});

// ---------------------------------------------------------------------------
// #30042 — the data key's file is chosen in start(), before every
// `kernel:ready` reader
// ---------------------------------------------------------------------------

/** Records, at `kernel:ready`, which key file the process env names by then. */
class KeyFileAtReadyProbe implements Plugin {
  name = 'com.objectstack.test.key-file-at-ready';
  version = '0.0.0';
  type = 'standard' as const;
  channelAtReady: string | undefined = 'never-ran';
  candidateAtReady: string | undefined = 'never-ran';
  init = async (ctx: PluginContext) => {
    ctx.hook('kernel:ready', async () => {
      this.channelAtReady = process.env[KEY_FILE_CHANNEL_ENV];
      this.candidateAtReady = process.env[KEY_FILE_CANDIDATE_CHANNEL_ENV];
    });
  };
}

describe('#30042 — the settings service chooses the data key file at start(), with the database open', () => {
  const touched = [KEY_FILE_CHANNEL_ENV, KEY_FILE_CANDIDATE_CHANNEL_ENV, 'NODE_ENV'] as const;
  const saved = Object.fromEntries(touched.map((k) => [k, process.env[k]]));
  let dir: string | undefined;
  afterEach(() => {
    for (const k of touched) {
      if (saved[k] === undefined) delete process.env[k];
      else process.env[k] = saved[k];
    }
    if (dir) rmSync(dir, { recursive: true, force: true });
    dir = undefined;
    vi.restoreAllMocks();
  });

  /** Two key files, one stored row sealed under `sealedUnder`, and the channels a `both-differ` parent sets. */
  async function arrange(sealedUnder: 'legacy' | 'elsewhere') {
    dir = mkdtempSync(join(tmpdir(), 'os-30042-plugin-'));
    const canonical = join(dir, 'home', 'dev-crypto-key');
    const legacy = join(dir, 'project', 'dev-crypto-key');
    const keys: Record<string, Buffer> = {};
    for (const [name, file] of [['canonical', canonical], ['legacy', legacy]] as const) {
      keys[name] = randomBytes(32);
      mkdirSync(join(file, '..'), { recursive: true });
      writeFileSync(file, keys[name].toString('base64'), { mode: 0o600 });
    }
    const sealKey = sealedUnder === 'legacy' ? keys.legacy : randomBytes(32);
    const handle = await new LocalCryptoProvider({ key: sealKey }).encrypt('sk-start', {
      scope: 'settings',
      namespace: 'ai',
      key: 'openai_api_key',
    });
    const { driver, rowsOf } = makeMemoryDriver();
    rowsOf('sys_secret').set(handle.id, {
      id: handle.id,
      namespace: 'ai',
      key: 'openai_api_key',
      ciphertext: handle.ciphertext,
      kms_key_id: handle.kmsKeyId,
      alg: handle.alg,
      version: handle.version,
      created_at: new Date().toISOString(),
    });
    const engine = new ObjectQL();
    engine.registerDriver(driver, true);
    await engine.init();
    for (const o of [SysSetting, SysPlatformSetting, SysSecret, SysSettingAudit, SysPlatformSettingAudit]) {
      engine.registry.registerObject(o as any, OWNER_PACKAGE);
    }
    process.env[KEY_FILE_CHANNEL_ENV] = canonical;
    process.env[KEY_FILE_CANDIDATE_CHANNEL_ENV] = legacy;
    const probe = new KeyFileAtReadyProbe();
    const kernel = new LiteKernel({ logger: { level: 'error' } as never });
    kernel.use(new EnginePlugin(engine));
    kernel.use(new SettingsServicePlugin({ registerRoutes: false, manifests: [], actionHandlers: {} }));
    kernel.use(probe);
    return { kernel, probe, canonical, legacy };
  }

  it('a database sealed under the legacy key: every kernel:ready reader sees the legacy file chosen', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    const { kernel, probe, legacy } = await arrange('legacy');
    await kernel.bootstrap();
    expect(probe.channelAtReady).toBe(legacy);
    expect(probe.candidateAtReady).toBeUndefined();
  });

  it('production: a key that opens nothing stops the boot, naming both files', async () => {
    process.env.NODE_ENV = 'production';
    const { kernel, probe, canonical, legacy } = await arrange('elsewhere');
    const refusal = await kernel.bootstrap().then(() => undefined, (e: unknown) => e);
    expect(refusal).toBeInstanceOf(DataKeyOpensNothingError);
    expect((refusal as Error).message).toContain(canonical);
    expect((refusal as Error).message).toContain(legacy);
    expect(probe.channelAtReady).toBe('never-ran');
  });
});
