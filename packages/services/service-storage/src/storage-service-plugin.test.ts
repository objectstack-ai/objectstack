// Copyright (c) 2025 ObjectStack. Licensed under the Apache-2.0 license.

import { afterEach, describe, it, expect, vi } from 'vitest';
import { promises as fs } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import type { IStorageService } from '@objectstack/spec/contracts';
import { StorageServicePlugin } from './storage-service-plugin.js';
import { SwappableStorageService } from './swappable-storage-service.js';
import { LocalStorageAdapter } from './local-storage-adapter.js';
import { S3StorageAdapter } from './s3-storage-adapter.js';
import {
  LOCAL_ROOT_SHARED_ENV,
  MULTI_REPLICA_LOCAL_SIGNING_KEY_REFUSAL,
  MULTI_REPLICA_LOCAL_STORAGE_REFUSAL,
} from './multi-replica-local-root.js';
import { deriveLocalSigningSecret } from './local-signing-key.js';
import { isStorageTokenRefusal } from './local-storage-adapter.js';
import { DEV_AUTH_SECRET_FALLBACK, resetCloudManagedForTesting } from '@objectstack/core';

/**
 * Plugin-level integration test exercising the settings live-wire.
 * Uses a hand-rolled fake PluginContext + fake settings service rather
 * than booting a real kernel — service-storage has no driver / settings
 * deps and we want this test to stay cheap.
 */

function makeCtx() {
  const services = new Map<string, any>();
  const hooks: Array<() => Promise<void> | void> = [];
  // Captured so tests can assert on what a boot SAID, not just what it built —
  // #4096 is entirely about a warning that should not have been emitted.
  const logs: { info: string[]; warn: string[]; error: string[] } = { info: [], warn: [], error: [] };
  const ctx: any = {
    logger: {
      info: (m: string) => { logs.info.push(String(m)); },
      warn: (m: string) => { logs.warn.push(String(m)); },
      error: (m: string) => { logs.error.push(String(m)); },
    },
    _logs: logs,
    registerService: (name: string, svc: any) => { services.set(name, svc); },
    getService: <T>(name: string): T => {
      const s = services.get(name);
      if (!s) throw new Error(`service '${name}' not registered`);
      return s as T;
    },
    hook: (event: string, fn: () => Promise<void> | void) => {
      if (event === 'kernel:ready') hooks.push(fn);
    },
    _services: services,
    _flushReady: async () => { for (const h of hooks) await h(); },
  };
  return ctx;
}

// The real service resolves every key to a full `ResolvedSettingValue`
// (`{ value, source, … }`) — a fake that dropped `source` would model the
// exact defect #5536 fixed. Default `'global'` = an admin-saved row, which is
// what every pre-existing test here meant; the `sources` overrides pin the
// schema-default (`'default'`) and missing-source (`null` → key omitted)
// shapes per key.
function makeFakeSettings(
  initialValues: Record<string, any>,
  initialSources?: Record<string, string | null>,
) {
  let values = { ...initialValues };
  const sources = initialSources;
  const subs: Array<(ns: string) => void> = [];
  const actions = new Map<string, (input: any) => Promise<any>>();
  return {
    set values(v: Record<string, any>) { values = v; },
    get values() { return values; },
    createClient: (_ns: string) => ({}),
    getNamespace: async (_ns: string) => ({
      values: Object.fromEntries(Object.entries(values).map(([k, v]) => {
        const src = sources && k in sources ? sources[k] : 'global';
        return [k, src === null ? { value: v } : { value: v, source: src }];
      })),
    }),
    subscribe: (ns: string, fn: () => void) => { subs.push((n) => { if (n === ns) fn(); }); },
    registerAction: (ns: string, id: string, fn: (input: any) => Promise<any>) => {
      actions.set(`${ns}/${id}`, fn);
    },
    _emit: (ns: string) => subs.forEach((s) => s(ns)),
    _runAction: async (ns: string, id: string, input: any) => {
      const fn = actions.get(`${ns}/${id}`);
      if (!fn) throw new Error(`no action ${ns}/${id}`);
      return await fn(input);
    },
  };
}

describe('StorageServicePlugin: settings live-wire', () => {
  it('registers a SwappableStorageService as storage', async () => {
    const plugin = new StorageServicePlugin({
      adapter: 'local',
      local: { rootDir: await fs.mkdtemp(join(tmpdir(), 'oss-')) },
      registerRoutes: false,
    });
    const ctx = makeCtx();
    await plugin.init(ctx);
    // Plain call with a cast, not `getService<T>(...)` — the fake ctx's
    // getService is untyped, and each type-argument call adds a frozen-debt
    // TS2347 to this package's shrink-only type-check ledger.
    const svc = ctx.getService('storage') as IStorageService;
    expect(svc).toBeInstanceOf(SwappableStorageService);
  });

  // The alias-equivalence pin for the #9683 rename (maintainer ruling
  // 2026-08-18): `storage` is canonical, `file-storage` stays accepted as a
  // deprecated alias within v17, and both spellings MUST resolve the same
  // instance — anything else would fork the slot into two services.
  it('registers the deprecated file-storage alias as the SAME instance (#9683)', async () => {
    const plugin = new StorageServicePlugin({
      adapter: 'local',
      local: { rootDir: await fs.mkdtemp(join(tmpdir(), 'oss-')) },
      registerRoutes: false,
    });
    const ctx = makeCtx();
    await plugin.init(ctx);
    // Plain calls with casts, not `getService<T>(...)` — the fake ctx's
    // getService is untyped, and each type-argument call adds a frozen-debt
    // TS2347 to this package's shrink-only type-check ledger.
    const canonical = ctx.getService('storage') as IStorageService;
    const alias = ctx.getService('file-storage') as IStorageService;
    expect(alias).toBeInstanceOf(SwappableStorageService);
    expect(alias).toBe(canonical);
  });

  // #5536 control: an admin-saved row (`source: 'global'`, the fake's
  // default) is "configured" under BOTH the old value-presence criterion and
  // the new authored-source one — behaviour must stay byte-identical.
  it('swaps the inner adapter when storage settings change', async () => {
    const dirA = await fs.mkdtemp(join(tmpdir(), 'oss-a-'));
    const dirB = await fs.mkdtemp(join(tmpdir(), 'oss-b-'));

    const plugin = new StorageServicePlugin({
      adapter: 'local',
      local: { rootDir: dirA },
      registerRoutes: false,
    });
    const ctx = makeCtx();
    const settings = makeFakeSettings({ adapter: 'local', local_root: dirB });
    ctx.registerService('settings', settings);

    await plugin.init(ctx);
    await plugin.start(ctx);
    const proxy = ctx.getService('storage') as SwappableStorageService;
    const innerBefore = proxy.getInner();

    await ctx._flushReady();

    const innerAfter = proxy.getInner();
    expect(innerAfter).not.toBe(innerBefore);

    // The new adapter should point at dirB — verify by writing through
    // the proxy and checking the file lands in dirB.
    await proxy.upload('hello.txt', Buffer.from('world'));
    const onDisk = await fs.readFile(join(dirB, 'hello.txt'));
    expect(onDisk.toString()).toBe('world');
  });

  it('keeps the constructor adapter when settings has no values yet', async () => {
    const dirA = await fs.mkdtemp(join(tmpdir(), 'oss-keep-'));
    const plugin = new StorageServicePlugin({
      adapter: 'local',
      local: { rootDir: dirA },
      registerRoutes: false,
    });
    const ctx = makeCtx();
    const settings = makeFakeSettings({}); // no persisted values
    ctx.registerService('settings', settings);

    await plugin.init(ctx);
    await plugin.start(ctx);
    const proxy = ctx.getService('storage') as SwappableStorageService;
    const before = proxy.getInner();
    await ctx._flushReady();
    expect(proxy.getInner()).toBe(before);
  });

  // ── #5536: only an AUTHORED value may move the backing store ─────────────
  //
  // The two criteria — old "any value non-empty" and new
  // "source !== 'default'" — AGREE whenever an admin actually saved a value,
  // so the tests below sit deliberately on the disagreement: a non-empty
  // value whose source says nobody authored it.

  it('keeps the constructor adapter when every value is a schema default (#5536)', async () => {
    const dirA = await fs.mkdtemp(join(tmpdir(), 'oss-default-'));
    const plugin = new StorageServicePlugin({
      adapter: 'local',
      local: { rootDir: dirA },
      registerRoutes: false,
    });
    const ctx = makeCtx();
    // Non-empty values (the manifest defaults) that nobody ever authored:
    // the old "value present" criterion read this as configured and swapped
    // the deployment's adapter to the schema default; `source: 'default'`
    // says no one made that decision.
    const settings = makeFakeSettings(
      { adapter: 'local', local_root: './.objectstack/data/uploads', max_upload_mb: 100 },
      { adapter: 'default', local_root: 'default', max_upload_mb: 'default' },
    );
    ctx.registerService('settings', settings);

    await plugin.init(ctx);
    await plugin.start(ctx);
    const proxy = ctx.getService('storage') as SwappableStorageService;
    const before = proxy.getInner();
    await ctx._flushReady();
    expect(proxy.getInner()).toBe(before);
    expect(ctx._logs.warn.join('\n')).not.toContain('adapter swapped');
  });

  it('an authored save that touched no adapter key does not open the swap gate (#5536)', async () => {
    // The criterion is per-decision, exactly as plugin-email applies it per
    // key: an admin who saved only the upload limit did not author the
    // schema-default adapter, so the constructor's store stays.
    const dirA = await fs.mkdtemp(join(tmpdir(), 'oss-limits-'));
    const plugin = new StorageServicePlugin({
      adapter: 'local',
      local: { rootDir: dirA },
      registerRoutes: false,
    });
    const ctx = makeCtx();
    const settings = makeFakeSettings(
      { adapter: 'local', local_root: './.objectstack/data/uploads', max_upload_mb: 50 },
      { adapter: 'default', local_root: 'default', max_upload_mb: 'global' },
    );
    ctx.registerService('settings', settings);

    await plugin.init(ctx);
    await plugin.start(ctx);
    const proxy = ctx.getService('storage') as SwappableStorageService;
    const before = proxy.getInner();
    await ctx._flushReady();
    expect(proxy.getInner()).toBe(before);
  });

  it('a snapshot with no source at all lands on the no-swap side (#5536 reverse control)', async () => {
    // An un-upgraded / non-conforming settings implementation that omits
    // `source` must land on the conservative side, and the conservative side
    // here is the one that does NOT move the backing store on unattributable
    // authorship: files stay reachable through the adapter the deployment
    // declared, and a real admin save (which always carries `source`) can
    // still trigger the swap via the subscription.
    const dirA = await fs.mkdtemp(join(tmpdir(), 'oss-nosrc-a-'));
    const dirB = await fs.mkdtemp(join(tmpdir(), 'oss-nosrc-b-'));
    const plugin = new StorageServicePlugin({
      adapter: 'local',
      local: { rootDir: dirA },
      registerRoutes: false,
    });
    const ctx = makeCtx();
    const settings = makeFakeSettings(
      { adapter: 'local', local_root: dirB },
      { adapter: null, local_root: null },
    );
    ctx.registerService('settings', settings);

    await plugin.init(ctx);
    await plugin.start(ctx);
    const proxy = ctx.getService('storage') as SwappableStorageService;
    const before = proxy.getInner();
    await ctx._flushReady();
    expect(proxy.getInner()).toBe(before);
  });

  // ── #4096: the swap decision, and what it says out loud ──────────────────
  //
  // The old value-presence gate (now the #5536 authored gate) was true on
  // every boot once an admin save had persisted the namespace, so this used
  // to rebuild and swap the adapter unconditionally and warn that "existing
  // files were NOT migrated" — about a swap from an adapter to an
  // identically-configured one, on a healthy server, forever.

  it('neither swaps nor warns when persisted settings match the running adapter', async () => {
    const dir = await fs.mkdtemp(join(tmpdir(), 'oss-same-'));
    const plugin = new StorageServicePlugin({
      adapter: 'local',
      local: { rootDir: dir },
      registerRoutes: false,
    });
    const ctx = makeCtx();
    // Exactly what the settings namespace holds after it persists its defaults:
    // values present (so `hasAny` is true) and identical to what is running.
    ctx.registerService('settings', makeFakeSettings({ adapter: 'local', local_root: dir }));

    await plugin.init(ctx);
    await plugin.start(ctx);
    const proxy = ctx.getService('storage') as SwappableStorageService;
    const before = proxy.getInner();

    await ctx._flushReady();

    expect(proxy.getInner()).toBe(before);
    expect(ctx._logs.warn.join('\n')).not.toContain('adapter swapped');
  });

  it('treats an implicit local root and its explicit default as the same store', async () => {
    // The real boot shape: the host leaves `local.rootDir` unset while the
    // settings namespace persists the schema default, so the two spellings of
    // one location must not read as a move.
    const plugin = new StorageServicePlugin({ adapter: 'local', registerRoutes: false });
    const ctx = makeCtx();
    ctx.registerService('settings', makeFakeSettings({ adapter: 'local', local_root: './storage' }));

    await plugin.init(ctx);
    await plugin.start(ctx);
    const proxy = ctx.getService('storage') as SwappableStorageService;
    const before = proxy.getInner();

    await ctx._flushReady();

    expect(proxy.getInner()).toBe(before);
    expect(ctx._logs.warn.join('\n')).not.toContain('adapter swapped');
  });

  it('still warns when the backing store really moves', async () => {
    // The guard has to survive the fix: Local → another root strands whatever
    // the old one held, and that is the whole point of the message.
    const dirA = await fs.mkdtemp(join(tmpdir(), 'oss-move-a-'));
    const dirB = await fs.mkdtemp(join(tmpdir(), 'oss-move-b-'));
    const plugin = new StorageServicePlugin({
      adapter: 'local',
      local: { rootDir: dirA },
      registerRoutes: false,
    });
    const ctx = makeCtx();
    ctx.registerService('settings', makeFakeSettings({ adapter: 'local', local_root: dirB }));

    await plugin.init(ctx);
    await plugin.start(ctx);
    await ctx._flushReady();

    const warned = ctx._logs.warn.join('\n');
    expect(warned).toContain('adapter swapped');
    expect(warned).toContain('were NOT migrated');
  });

  it('warns again on a later real move, having stayed quiet for the no-op', async () => {
    // The verdict is per-swap state, so a quiet boot must not disarm the next
    // genuine migration.
    const dir = await fs.mkdtemp(join(tmpdir(), 'oss-seq-'));
    const moved = await fs.mkdtemp(join(tmpdir(), 'oss-seq-moved-'));
    const plugin = new StorageServicePlugin({
      adapter: 'local',
      local: { rootDir: dir },
      registerRoutes: false,
    });
    const ctx = makeCtx();
    const settings = makeFakeSettings({ adapter: 'local', local_root: dir });
    ctx.registerService('settings', settings);

    await plugin.init(ctx);
    await plugin.start(ctx);
    await ctx._flushReady();
    expect(ctx._logs.warn.join('\n')).not.toContain('adapter swapped');

    settings.values = { adapter: 'local', local_root: moved };
    settings._emit('storage');
    await new Promise((r) => setTimeout(r, 20));

    expect(ctx._logs.warn.join('\n')).toContain('adapter swapped');
  });

  it('registers a working storage/test action handler that round-trips a probe blob', async () => {
    const dir = await fs.mkdtemp(join(tmpdir(), 'oss-probe-'));
    const plugin = new StorageServicePlugin({
      adapter: 'local',
      local: { rootDir: dir },
      registerRoutes: false,
    });
    const ctx = makeCtx();
    const settings = makeFakeSettings({ adapter: 'local', local_root: dir });
    ctx.registerService('settings', settings);

    await plugin.init(ctx);
    await plugin.start(ctx);
    await ctx._flushReady();

    const result = await settings._runAction('storage', 'test', {
      values: { adapter: 'local', local_root: dir },
    });
    expect(result.ok).toBe(true);
    expect(result.severity).toBe('info');
    // Probe file should be cleaned up
    const left = await fs.readdir(join(dir, '__objectstack_probe__')).catch(() => []);
    expect(left).toEqual([]);
  });

  it('storage/test reports the underlying error on failure', async () => {
    const plugin = new StorageServicePlugin({
      adapter: 'local',
      local: { rootDir: await fs.mkdtemp(join(tmpdir(), 'oss-err-')) },
      registerRoutes: false,
    });
    const ctx = makeCtx();
    const settings = makeFakeSettings({});
    ctx.registerService('settings', settings);

    await plugin.init(ctx);
    await plugin.start(ctx);
    await ctx._flushReady();

    // S3 with bogus config — buildAdapterFromValues throws on missing
    // bucket/region.
    const result = await settings._runAction('storage', 'test', {
      values: { adapter: 's3', s3_bucket: '', s3_region: '' },
    });
    expect(result.ok).toBe(false);
    expect(result.severity).toBe('error');
  });

  it('does not bind to settings when bindToSettings=false', async () => {
    const dir = await fs.mkdtemp(join(tmpdir(), 'oss-nobind-'));
    const plugin = new StorageServicePlugin({
      adapter: 'local',
      local: { rootDir: dir },
      registerRoutes: false,
      bindToSettings: false,
    });
    const ctx = makeCtx();
    const settings = makeFakeSettings({ adapter: 'local', local_root: '/other' });
    ctx.registerService('settings', settings);

    await plugin.init(ctx);
    await plugin.start(ctx);
    const proxy = ctx.getService('storage') as SwappableStorageService;
    const before = proxy.getInner();
    await ctx._flushReady();
    expect(proxy.getInner()).toBe(before); // no swap
  });
});

describe('StorageServicePlugin: sys_file orphan lifecycle wiring (#2755)', () => {
  it('installs sys_attachment hooks and registers the sys_file reap guard at kernel:ready', async () => {
    const dir = await fs.mkdtemp(join(tmpdir(), 'oss-lifecycle-'));
    const plugin = new StorageServicePlugin({ adapter: 'local', local: { rootDir: dir }, registerRoutes: false });
    const ctx = makeCtx();

    const hookEvents: string[] = [];
    const globalHookEvents: string[] = [];
    const sysFileHookEvents: string[] = [];
    const middlewares: Array<{ object?: string }> = [];
    ctx.registerService('objectql', {
      registerHook: (event: string, _fn: unknown, opts: any) => {
        // File-reference ownership (ADR-0104 D3 wave 2) registers GLOBALLY —
        // any object may declare a file-class field. The create-side guard of
        // sys_file's storage-owned columns is scoped to sys_file. Everything
        // else is scoped to sys_attachment.
        if (opts?.object === undefined) {
          globalHookEvents.push(event);
          return;
        }
        if (opts?.object === 'sys_file') {
          sysFileHookEvents.push(event);
          return;
        }
        expect(opts?.object).toBe('sys_attachment');
        hookEvents.push(event);
      },
      getObject: () => undefined,
      registerMiddleware: (_fn: unknown, opts: any) => {
        middlewares.push({ object: opts?.object });
      },
      find: async () => [],
      findOne: async () => null,
      update: async () => ({}),
    });
    const guards: Array<{ object: string; guard: unknown }> = [];
    ctx.registerService('lifecycle', {
      registerReapGuard: (object: string, guard: unknown) => guards.push({ object, guard }),
    });

    await plugin.init(ctx);
    await plugin.start(ctx);
    await ctx._flushReady();

    // Lifecycle hooks (afterDelete/afterInsert, plus afterUpdate since #10171
    // gave the update verb its detach leg) + access hooks
    // (beforeInsert/beforeUpdate/beforeDelete; commit da891e0ef added the update verb)
    // — see attachment-lifecycle.ts and attachment-access-hooks.ts.
    //
    // [#10240] There is exactly ONE `beforeDelete` here, and it is the access
    // guard's. The lifecycle module used to register a second one purely to
    // stash file ids for its `afterDelete` — a hand-off a predicate delete
    // silently dropped, because per-row dispatch gives each row a fresh
    // context per phase (#5574). The id now comes from `ctx.previous`, so the
    // registration has no work left and is gone; a second `beforeDelete`
    // reappearing here means the stash mechanism came back with it.
    //
    // The second `beforeInsert`/`beforeUpdate` pair is the file half of the
    // write gate (`installAttachmentFileReferenceGate`): the `file_id` a row
    // names must be a file its caller may open. The third is the per-object
    // opt-in (`enable.files`, `attachment-files-opt-in.ts`, #32754 route A).
    expect(hookEvents.sort()).toEqual([
      'afterDelete',
      'afterInsert',
      'afterUpdate',
      'beforeDelete',
      'beforeInsert',
      'beforeInsert',
      'beforeInsert',
      'beforeUpdate',
      'beforeUpdate',
      'beforeUpdate',
    ]);
    // The storage-owned columns' create-side guard
    // (sys-file-storage-owned-columns.ts): one `beforeInsert`, nothing else.
    expect(sysFileHookEvents).toEqual(['beforeInsert']);
    // Field-reference ownership: claim/copy on write, release on delete
    // (file-reference-lifecycle.ts). Registered without an object filter.
    expect(globalHookEvents.sort()).toEqual([
      'afterDelete',
      'afterInsert',
      'afterUpdate',
      'beforeDelete',
      'beforeInsert',
      'beforeUpdate',
    ]);
    // Two reap guards: sys_file (#2755) + sys_upload_session multipart-abort (#2970).
    expect(guards.map((g) => g.object).sort()).toEqual(['sys_file', 'sys_upload_session']);
    expect(guards.every((g) => typeof g.guard === 'function')).toBe(true);
    // Read-visibility middleware registered on sys_attachment (#2970 item 1).
    expect(middlewares).toEqual([{ object: 'sys_attachment' }]);
  });

  // [#21729] The ruling's pairing: the alternate match that relieves the
  // platform's delete floor is contributed TOGETHER with the gate that judges
  // it — where the gate is installed, and nowhere else.
  it('contributes the delete-floor alternate exactly once, beside the gate it defers to', async () => {
    const dir = await fs.mkdtemp(join(tmpdir(), 'oss-floor-alt-'));
    const plugin = new StorageServicePlugin({ adapter: 'local', local: { rootDir: dir }, registerRoutes: false });
    const ctx = makeCtx();
    const order: string[] = [];
    ctx.registerService('objectql', {
      registerHook: (event: string, _fn: unknown, opts: any) => {
        if (opts?.object === 'sys_attachment' && event === 'beforeDelete') order.push('gate');
      },
      getObject: () => undefined,
      registerMiddleware: () => {},
      find: async () => [],
      findOne: async () => null,
      update: async () => ({}),
    });
    const contributions: unknown[][] = [];
    ctx.registerService('security', {
      contributeOwnershipFloorAlternates: (...args: unknown[]) => {
        order.push('alternate');
        contributions.push(args);
      },
    });

    await plugin.init(ctx);
    await plugin.start(ctx);
    await ctx._flushReady();

    expect(contributions).toEqual([
      [
        'com.objectstack.service.storage',
        [{ name: 'sys_attachment_parent_editor_delete', object: 'sys_attachment', operation: 'delete', using: 'id != null' }],
      ],
    ]);
    // The gate is installed first; the relief never exists without it.
    expect(order).toEqual(['gate', 'alternate']);
  });

  it('contributes nothing where the gate is not installed (an engine with no hook seam)', async () => {
    const dir = await fs.mkdtemp(join(tmpdir(), 'oss-floor-alt-nogate-'));
    const plugin = new StorageServicePlugin({ adapter: 'local', local: { rootDir: dir }, registerRoutes: false });
    const ctx = makeCtx();
    // An engine the gate cannot be installed on — no `registerHook`.
    ctx.registerService('objectql', { find: async () => [], findOne: async () => null });
    const contribute = { calls: 0 };
    ctx.registerService('security', {
      contributeOwnershipFloorAlternates: () => {
        contribute.calls += 1;
      },
    });

    await plugin.init(ctx);
    await plugin.start(ctx);
    await ctx._flushReady();

    expect(contribute.calls).toBe(0);
  });

  // Every member's attachment grant (read and create on sys_attachment) is
  // contributed only once ALL FOUR attachment gates are in place — the write
  // rule, the read-visibility middleware, the download door's parent-record
  // check and the per-object opt-in gate — after the last of this plugin's,
  // and never on a kernel that lacks one (maintainer ruling;
  // `attachment-member-grant.ts`).
  describe("the members' attachment grant, contributed beside the attachment gates", () => {
    const MEMBER_SET = {
      name: 'storage_attachment_member',
      objects: { sys_attachment: { allowRead: true, allowCreate: true } },
    };

    async function bootWith(engine: Record<string, unknown>, opts: { auth?: boolean; auditService?: boolean } = {}) {
      const dir = await fs.mkdtemp(join(tmpdir(), 'oss-member-grant-'));
      const plugin = new StorageServicePlugin({ adapter: 'local', local: { rootDir: dir }, registerRoutes: false });
      const ctx = makeCtx();
      const order: string[] = [];
      const contributions: unknown[][] = [];
      ctx.registerService('objectql', {
        find: async () => [],
        findOne: async () => null,
        update: async () => ({}),
        getObject: () => undefined,
        ...engine,
      });
      if (opts.auth !== false) ctx.registerService('auth', { api: {} });
      // A service registered under the name of another capability that also
      // enforces the opt-in decides nothing here: only an installed gate does.
      if (opts.auditService) ctx.registerService('audit', {});
      ctx.registerService('security', {
        contributeOwnershipFloorAlternates: () => {},
        contributePlatformBaselineSet: (...args: unknown[]) => {
          order.push('grant');
          contributions.push(args);
          return { name: 'storage_attachment_member', joined: true };
        },
      });
      await plugin.init(ctx);
      await plugin.start(ctx);
      await ctx._flushReady();
      return { ctx, order, contributions };
    }

    /** Objects by name: `opted` declares the attachment opt-in, `plain` does not. */
    const getSchema = (name: string) =>
      name === 'opted' ? { name, enable: { files: true } } : name === 'plain' ? { name, enable: {} } : undefined;

    /** A context-less insert naming `parentObject`: only the opt-in gate has anything to say to it. */
    const probe = (parentObject: string) => ({ input: { data: { parent_object: parentObject } } });

    /** The `sys_attachment` insert gates, in installation order, each labelled by how it answers the probe. */
    async function insertGates(handlers: Array<(ctx: unknown) => unknown>): Promise<string[]> {
      const labels: string[] = [];
      for (const fn of handlers) {
        try {
          await fn(probe('plain'));
          labels.push('write rule');
        } catch (err) {
          labels.push((err as { code?: string }).code === 'FILES_DISABLED' ? 'opt-in' : `refused ${String(err)}`);
        }
      }
      return labels;
    }

    function recordingEngine(order: string[]) {
      const inserts: Array<(ctx: unknown) => unknown> = [];
      const updates: Array<(ctx: unknown) => unknown> = [];
      return {
        inserts,
        updates,
        engine: {
          getSchema,
          registerHook: (event: string, fn: (ctx: unknown) => unknown, opts: any) => {
            if (opts?.object !== 'sys_attachment') return;
            if (event === 'beforeInsert') {
              order.push(`insert gate ${inserts.length}`);
              inserts.push(fn);
            }
            if (event === 'beforeUpdate') updates.push(fn);
          },
          registerMiddleware: (_fn: unknown, opts: any) => {
            if (opts?.object === 'sys_attachment') order.push('read visibility');
          },
        },
      };
    }

    it('contributes the set exactly once, after the opt-in gate, the write rule and the read-visibility middleware', async () => {
      const order: string[] = [];
      const rec = recordingEngine(order);
      const booted = await bootWith(rec.engine);
      expect(booted.contributions).toEqual([['com.objectstack.service.storage', expect.objectContaining(MEMBER_SET)]]);
      // The grant comes last; it never exists without the gates before it.
      expect([...order, ...booted.order]).toEqual(['insert gate 0', 'insert gate 1', 'insert gate 2', 'read visibility', 'grant']);
      // The opt-in answers first, before any question about the caller.
      expect(await insertGates(rec.inserts)).toEqual(['opt-in', 'write rule', 'write rule']);
      expect(booted.ctx._logs.warn.filter((w: string) => w.includes('NOT granted attachments'))).toEqual([]);
    });

    it('a kernel without any other capability that enforces the opt-in: the gate is this service\'s own, so the grant is handed out and the opt-in still refuses', async () => {
      const rec = recordingEngine([]);
      const booted = await bootWith(rec.engine);
      expect(() => booted.ctx.getService('audit')).toThrow();
      expect(booted.contributions).toHaveLength(1);
      // insert and re-point alike
      for (const gate of [rec.inserts[0], rec.updates[0]]) {
        await expect(gate(probe('plain'))).rejects.toMatchObject({ code: 'FILES_DISABLED', status: 403, object: 'plain' });
        await expect(gate(probe('unknown_object'))).rejects.toMatchObject({ code: 'FILES_DISABLED', status: 403 });
        await expect(gate(probe('opted'))).resolves.toBeUndefined();
      }
    });

    it('an engine without the middleware seam: no read-visibility gate, so no grant — said at warn', async () => {
      const booted = await bootWith({ registerHook: () => {} });
      expect(booted.contributions).toEqual([]);
      const warned = booted.ctx._logs.warn.filter((w: string) => w.includes('NOT granted attachments'));
      expect(warned).toHaveLength(1);
      expect(warned[0]).toContain('read-visibility');
    });

    it('a kernel without an auth service: no download check binds, so no grant — said at warn', async () => {
      const booted = await bootWith({ registerHook: () => {}, registerMiddleware: () => {} }, { auth: false });
      expect(booted.contributions).toEqual([]);
      const warned = booted.ctx._logs.warn.filter((w: string) => w.includes('NOT granted attachments'));
      expect(warned).toHaveLength(1);
      expect(warned[0]).toContain("download door's parent-record check");
    });

    it('a kernel that registers a service by the name of another opt-in enforcer, on an engine without the hook seam: no opt-in gate, so no grant — the name counts for nothing', async () => {
      const booted = await bootWith({ registerMiddleware: () => {} }, { auditService: true });
      expect(booted.ctx.getService('audit')).toBeDefined();
      expect(booted.contributions).toEqual([]);
      const warned = booted.ctx._logs.warn.filter((w: string) => w.includes('NOT granted attachments'));
      expect(warned).toHaveLength(1);
      expect(warned[0]).toContain('per-object attachment opt-in gate');
    });

    it('an engine without the hook seam: no write rule, so no grant — said at warn', async () => {
      const booted = await bootWith({ registerMiddleware: () => {} });
      expect(booted.contributions).toEqual([]);
      const warned = booted.ctx._logs.warn.filter((w: string) => w.includes('NOT granted attachments'));
      expect(warned).toHaveLength(1);
      expect(warned[0]).toContain('write rule');
    });
  });

  it('degrades silently on a bare kernel (no engine, no lifecycle service)', async () => {
    const dir = await fs.mkdtemp(join(tmpdir(), 'oss-bare-'));
    const plugin = new StorageServicePlugin({ adapter: 'local', local: { rootDir: dir }, registerRoutes: false });
    const ctx = makeCtx();

    await plugin.init(ctx);
    await plugin.start(ctx);
    await expect(ctx._flushReady()).resolves.toBeUndefined();
  });
});

// Fresh-datastore attestation (#3438, ADR-0104) moved to PlatformObjectsPlugin
// with the sys_migration registration it belongs to (#4243) — its tests live in
// @objectstack/platform-objects (src/plugin.test.ts).

// cloud#3814: several replicas declared over the redis cluster driver may not
// serve uploads from an unshared local root. The adapter in use is decided at
// `kernel:ready` (settings swap S3 in there), so every case boots through it.
describe('StorageServicePlugin: local root under declared replicas (cloud#3814)', () => {
  afterEach(() => { vi.unstubAllEnvs(); });

  /** Several replicas declared; `OS_EXPECT_MULTI_NODE` cleared so only the count speaks. */
  function declareReplicas(): void {
    vi.stubEnv('OS_EXPECT_MULTI_NODE', '');
    vi.stubEnv('OS_CLUSTER_REPLICAS', '3');
    vi.stubEnv('OS_AUTH_SECRET', 'one-secret-on-every-replica');
  }

  function undeclared(): void {
    vi.stubEnv('OS_EXPECT_MULTI_NODE', '');
    vi.stubEnv('OS_CLUSTER_REPLICAS', '');
  }

  async function bootLocal(
    opts: { driver?: string; settings?: ReturnType<typeof makeFakeSettings>; signingSecret?: string } = {},
  ) {
    const plugin = new StorageServicePlugin({
      adapter: 'local',
      local: { rootDir: await fs.mkdtemp(join(tmpdir(), 'oss-replicas-')), signingSecret: opts.signingSecret },
      registerRoutes: false,
    });
    const ctx = makeCtx();
    if (opts.driver !== undefined) ctx.registerService('cluster', { driver: opts.driver });
    if (opts.settings) ctx.registerService('settings', opts.settings);
    await plugin.init(ctx);
    await plugin.start(ctx);
    return { plugin, ctx, proxy: ctx.getService('storage') as SwappableStorageService };
  }

  /** `storage` settings selecting S3, pinned by env the way `OS_STORAGE_ADAPTER=s3` pins them. */
  function s3Settings() {
    const values = { adapter: 's3', s3_bucket: 'uploads', s3_region: 'us-east-1' };
    return makeFakeSettings(values, { adapter: 'env', s3_bucket: 'env', s3_region: 'env' });
  }

  it('refuses the boot on a local root with no shared-root declaration, naming the S3 settings and the switch', async () => {
    declareReplicas();
    vi.stubEnv(LOCAL_ROOT_SHARED_ENV, '');
    const { ctx } = await bootLocal({ driver: 'redis' });

    const boot = ctx._flushReady();
    await expect(boot).rejects.toThrow(MULTI_REPLICA_LOCAL_STORAGE_REFUSAL);
    await expect(boot).rejects.toThrow(/OS_STORAGE_ADAPTER=s3/);
    await expect(boot).rejects.toThrow(new RegExp(`${LOCAL_ROOT_SHARED_ENV}=true`));
  });

  it('boots on a local root the operator declares shared', async () => {
    declareReplicas();
    vi.stubEnv(LOCAL_ROOT_SHARED_ENV, ' TRUE ');
    const { ctx, proxy } = await bootLocal({ driver: 'redis' });

    await expect(ctx._flushReady()).resolves.toBeUndefined();
    expect(proxy.getInner()).toBeInstanceOf(LocalStorageAdapter);
  });

  it('boots when the storage settings select S3', async () => {
    declareReplicas();
    vi.stubEnv(LOCAL_ROOT_SHARED_ENV, '');
    const { ctx, proxy } = await bootLocal({ driver: 'redis', settings: s3Settings() });

    await expect(ctx._flushReady()).resolves.toBeUndefined();
    expect(proxy.getInner()).toBeInstanceOf(S3StorageAdapter);
  });

  // CONTROLS: R3 — outside the declaration nothing changes. Green before and
  // after the change by construction; ⛔ not ablation evidence.
  it.each([
    ['no replicas declared, redis driver', undeclared, 'redis'],
    ['replicas declared, memory driver', declareReplicas, 'memory'],
    ['replicas declared, no cluster service', declareReplicas, undefined],
  ] as const)('CONTROL: boots on a local root — %s', async (_name, env, driver) => {
    env();
    vi.stubEnv(LOCAL_ROOT_SHARED_ENV, '');
    const { ctx, proxy } = await bootLocal({ driver });

    await expect(ctx._flushReady()).resolves.toBeUndefined();
    expect(proxy.getInner()).toBeInstanceOf(LocalStorageAdapter);
  });

  it('refuses a settings change onto a local root and keeps the S3 adapter serving', async () => {
    declareReplicas();
    vi.stubEnv(LOCAL_ROOT_SHARED_ENV, '');
    const settings = s3Settings();
    const { ctx, proxy } = await bootLocal({ driver: 'redis', settings });
    await ctx._flushReady();
    const s3 = proxy.getInner();
    expect(s3).toBeInstanceOf(S3StorageAdapter);

    settings.values = { adapter: 'local', local_root: await fs.mkdtemp(join(tmpdir(), 'oss-replicas-swap-')) };
    settings._emit('storage');
    await vi.waitFor(() => expect(ctx._logs.error.join('\n')).toContain(MULTI_REPLICA_LOCAL_STORAGE_REFUSAL));

    expect(proxy.getInner()).toBe(s3);
  });

  it('applies a settings change onto a local root the operator declares shared', async () => {
    declareReplicas();
    vi.stubEnv(LOCAL_ROOT_SHARED_ENV, 'true');
    const settings = s3Settings();
    const { ctx, proxy } = await bootLocal({ driver: 'redis', settings });
    await ctx._flushReady();
    const s3 = proxy.getInner();

    settings.values = { adapter: 'local', local_root: await fs.mkdtemp(join(tmpdir(), 'oss-replicas-swap-')) };
    settings._emit('storage');
    await vi.waitFor(() => expect(proxy.getInner()).toBeInstanceOf(LocalStorageAdapter));

    expect(proxy.getInner()).not.toBe(s3);
    expect(ctx._logs.error).toEqual([]);
  });

  /** Replicas declared over a shared root, with no secret they share. */
  function declareReplicasWithoutSecret(): void {
    declareReplicas();
    vi.stubEnv(LOCAL_ROOT_SHARED_ENV, 'true');
    vi.stubEnv('OS_AUTH_SECRET', '');
  }

  it('refuses the boot on a shared local root when no secret is shared, naming the variable', async () => {
    declareReplicasWithoutSecret();
    const { ctx } = await bootLocal({ driver: 'redis' });

    const boot = ctx._flushReady();
    await expect(boot).rejects.toThrow(MULTI_REPLICA_LOCAL_SIGNING_KEY_REFUSAL);
    await expect(boot).rejects.toThrow(/OS_AUTH_SECRET=/);
  });

  it('boots without the variable when the host passes its own signing secret', async () => {
    declareReplicasWithoutSecret();
    const { ctx } = await bootLocal({ driver: 'redis', signingSecret: 'host-secret' });
    await expect(ctx._flushReady()).resolves.toBeUndefined();
  });

  it('boots without the variable when the storage settings select S3, and refuses a change back to local', async () => {
    declareReplicasWithoutSecret();
    const settings = s3Settings();
    const { ctx, proxy } = await bootLocal({ driver: 'redis', settings });
    await expect(ctx._flushReady()).resolves.toBeUndefined();
    const s3 = proxy.getInner();
    expect(s3).toBeInstanceOf(S3StorageAdapter);

    settings.values = { adapter: 'local', local_root: await fs.mkdtemp(join(tmpdir(), 'oss-replicas-swap-')) };
    settings._emit('storage');
    await vi.waitFor(() => expect(ctx._logs.error.join('\n')).toContain(MULTI_REPLICA_LOCAL_SIGNING_KEY_REFUSAL));
    expect(proxy.getInner()).toBe(s3);
  });
});

// A link is redeemed by whichever replica the load balancer picks, so each of
// these "replicas" is a plugin of its own over one root, as two processes are.
describe('StorageServicePlugin: a local link signed by one replica opens on the others', () => {
  const KEY = 'user/f1/a.txt';

  afterEach(() => {
    vi.unstubAllEnvs();
    resetCloudManagedForTesting();
  });

  function secretIs(value: string | undefined): void {
    vi.stubEnv('OS_AUTH_SECRET', value);
    vi.stubEnv('AUTH_SECRET', undefined);
    vi.stubEnv('BETTER_AUTH_SECRET', undefined);
  }

  async function replica(rootDir: string, opts: { signingSecret?: string; settings?: unknown } = {}) {
    const plugin = new StorageServicePlugin({
      adapter: 'local',
      local: { rootDir, signingSecret: opts.signingSecret },
      registerRoutes: false,
    });
    const ctx = makeCtx();
    if (opts.settings) ctx.registerService('settings', opts.settings);
    await plugin.init(ctx);
    await plugin.start(ctx);
    await ctx._flushReady();
    const proxy = ctx.getService('storage') as SwappableStorageService;
    return { proxy, local: () => proxy.getInner() as LocalStorageAdapter };
  }

  const root = () => fs.mkdtemp(join(tmpdir(), 'oss-links-'));
  const tokenOf = (url: string) => url.split('/_local/raw/')[1]!;
  const putToken = async (a: LocalStorageAdapter) => tokenOf((await a.getPresignedUpload(KEY, 60)).uploadUrl);
  const getToken = async (a: LocalStorageAdapter) => tokenOf((await a.getPresignedDownload(KEY, 60)).downloadUrl);

  /** Whether `adapter` honours the token; any error but the refusal is a fault of the test. */
  function opens(adapter: LocalStorageAdapter, token: string, op: 'put' | 'get'): boolean {
    try {
      return adapter.verifyToken(token, op).k === KEY;
    } catch (err) {
      if (isStorageTokenRefusal(err)) return false;
      throw err;
    }
  }

  it('one secret: PUT and GET links open on either replica, and a changed or expired one on neither', async () => {
    secretIs('shared-secret');
    const rootDir = await root();
    const a = (await replica(rootDir)).local();
    const b = (await replica(rootDir)).local();

    for (const [signer, other] of [[a, b], [b, a]] as const) {
      const put = await putToken(signer);
      expect(opens(other, put, 'put')).toBe(true);
      expect(opens(other, await getToken(signer), 'get')).toBe(true);
      // Same signature over another key, and a PUT link used to read.
      const payload = Buffer.from(JSON.stringify({ k: 'user/f2/b.txt', exp: 9e9, op: 'put' })).toString('base64url');
      expect(opens(other, `${payload}.${put.split('.')[1]}`, 'put')).toBe(false);
      expect(opens(other, put, 'get')).toBe(false);
    }

    const stale = await getToken(a);
    vi.useFakeTimers({ now: Date.now() + 120_000 });
    try {
      expect(opens(b, stale, 'get')).toBe(false);
    } finally {
      vi.useRealTimers();
    }
  });

  it('different secrets: each replica refuses the links of the other', async () => {
    const rootDir = await root();
    secretIs('secret-one');
    const a = (await replica(rootDir)).local();
    secretIs('secret-two');
    const b = (await replica(rootDir)).local();
    expect(opens(b, await putToken(a), 'put')).toBe(false);
    expect(opens(a, await getToken(b), 'get')).toBe(false);
  });

  it('signs with a derived key, never the raw secret, and an explicit signingSecret wins over it', async () => {
    secretIs('shared-secret');
    const rootDir = await root();
    const derived = (await replica(rootDir)).local();
    const explicit = (await replica(rootDir, { signingSecret: 'host-secret' })).local();
    const signedWith = (signingSecret: string) => new LocalStorageAdapter({ rootDir, signingSecret });

    expect(opens(signedWith('shared-secret'), await getToken(derived), 'get')).toBe(false);
    expect(opens(signedWith(deriveLocalSigningSecret('shared-secret')), await getToken(derived), 'get')).toBe(true);
    expect(opens(signedWith('host-secret'), await getToken(explicit), 'get')).toBe(true);
    expect(opens(derived, await getToken(explicit), 'get')).toBe(false);
  });

  it.each([['a shared secret', 'shared-secret'], ['no secret', undefined]])(
    'a settings change keeps the links signed before it valid — %s',
    async (_name, secret) => {
      secretIs(secret);
      const settings = makeFakeSettings({ adapter: 'local', local_root: await root() });
      const { proxy, local } = await replica(await root(), { settings });
      const before = local();
      const put = await putToken(before);

      settings.values = { adapter: 'local', local_root: await root() };
      settings._emit('storage');
      await vi.waitFor(() => expect(proxy.getInner()).not.toBe(before));

      expect(opens(local(), put, 'put')).toBe(true);
    },
  );

  it('no secret: a random key per process, and never the published development secret', async () => {
    secretIs(undefined);
    vi.stubEnv('NODE_ENV', 'development');
    const rootDir = await root();
    const a = (await replica(rootDir)).local();
    const b = (await replica(rootDir)).local();
    const token = await getToken(a);
    expect(opens(a, token, 'get')).toBe(true);
    expect(opens(b, token, 'get')).toBe(false);
    const forger = new LocalStorageAdapter({ rootDir, signingSecret: deriveLocalSigningSecret(DEV_AUTH_SECRET_FALLBACK) });
    expect(opens(a, await getToken(forger), 'get')).toBe(false);
  });

  it('a cloud-managed process: environments on one OS_AUTH_SECRET refuse the links of each other', async () => {
    secretIs('shared-secret');
    vi.stubEnv('OS_CLOUD_MANAGED', '1');
    resetCloudManagedForTesting();
    const a = (await replica(await root())).local();
    const b = (await replica(await root())).local();
    expect(opens(b, await getToken(a), 'get')).toBe(false);
  });
});
