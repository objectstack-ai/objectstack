// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.
// test-budget: 20 — whole-package import: the composition under test imports `@objectstack/runtime` cold for the AppPlugin it composes, as `os serve` does, and that one import is about 9.9 s of the file locally (plugin-auth's src and service-automation follow on their own triggers); every case is in process, no spawn; slowest CI reading 15.9 s (run 41271604267) of the five scheduled ci.yml runs 41199450735 to 41271604267 (slice 23's offender table), x 1.25, rounded up

import { describe, it, expect, afterEach, beforeEach } from 'vitest';
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { SqlDriver } from '@objectstack/driver-sql';
import { SchemaRegistry } from '@objectstack/objectql';
// Paid at collection, not in a case's clocked window: the modules the source
// under test loads with `await import(…)` (check:test-source-alias).
import '@objectstack/platform-objects/plugin';
import '@objectstack/plugin-security';
import '@objectstack/rest';
import '@objectstack/cloud-connection';
import '@objectstack/runtime';
import {
  findHostConfig,
  composeForDeclarations,
  composeProviderForDeclarations,
  createDeclarationBootLifecycle,
  buildSchemaMigrationPlugins,
  measureComposedCoverage,
  describeUnloadableHostConfig,
  NO_DDL_EXECUTED_NOTICE,
  type SchemaMigrationComposition,
} from './schema-migration-plugins.js';

// Pay the first transform of these dist-resolved workspace deps at MODULE LOAD:
// the composition reaches them through dynamic `import()`s, which vitest clocks
// (`scripts/check-test-source-alias.mjs`).
import '@objectstack/metadata-protocol';
import '@objectstack/service-datasource';
import '@objectstack/spec/system';

/**
 * Unit half of #12938 — the composition's own decisions, without a database.
 *
 * The integration half (`schema-migrate.host-composition.integration.test.ts`)
 * proves the composed set reaches the driver and that a `plan` over it writes
 * nothing. This file pins the three decisions that file cannot isolate: which
 * config spellings count, what a declaration-phase composition preserves and
 * suppresses, and what is composed for each of the three shapes a project can
 * be in (no host at all / a host that loads / a host that does not).
 */

/** The declaration boot's write guard (#13332) — first in every composed list. */
const WRITE_GUARD = 'com.objectstack.cli.declaration-boot-write-guard';

const dirs: string[] = [];
function tempProject(): string {
  const dir = mkdtempSync(join(tmpdir(), 'os-12938-unit-'));
  dirs.push(dir);
  return dir;
}

afterEach(() => {
  while (dirs.length > 0) {
    const dir = dirs.pop()!;
    try { rmSync(dir, { recursive: true, force: true }); } catch { /* best-effort */ }
  }
});

describe('findHostConfig', () => {
  it('returns null when the directory holds no config — the shape that must stay unchanged', () => {
    expect(findHostConfig(tempProject())).toBeNull();
  });

  it.each(['objectstack.config.ts', 'objectstack.config.js', 'objectstack.config.mjs'])(
    'finds %s',
    (name) => {
      const dir = tempProject();
      writeFileSync(join(dir, name), 'export default {};\n');
      expect(findHostConfig(dir)).toBe(join(dir, name));
    },
  );

  it('prefers .ts over .js, the same order resolveConfigPath auto-detects in', () => {
    const dir = tempProject();
    writeFileSync(join(dir, 'objectstack.config.js'), 'export default {};\n');
    writeFileSync(join(dir, 'objectstack.config.ts'), 'export default {};\n');
    expect(findHostConfig(dir)).toBe(join(dir, 'objectstack.config.ts'));
  });
});

describe('composeForDeclarations', () => {
  class FakePlugin {
    name = 'com.example.fake';
    version = '2.1.0';
    type = 'standard';
    dependencies = ['com.objectstack.engine.objectql'];
    optionalDependencies = ['com.example.optional'];
    requiresServices = ['manifest'];
    providesServices = ['example.thing'];
    calls: string[] = [];
    async init(): Promise<void> { this.calls.push('init'); }
    async start(): Promise<void> { this.calls.push('start'); }
    async destroy(): Promise<void> { this.calls.push('destroy'); }
  }

  it('runs init, does NOT run start, and still forwards destroy', async () => {
    const inner = new FakePlugin();
    const wrapped = composeForDeclarations(inner);

    await wrapped.init();
    await wrapped.start();
    await wrapped.destroy();

    // `start` is the phase every measured seeder writes from; `init` is where
    // the kernel contract puts the object declarations this command needs.
    expect(inner.calls).toEqual(['init', 'destroy']);
  });

  it('preserves every member the kernel orders and de-dups on', () => {
    const inner = new FakePlugin();
    const wrapped = composeForDeclarations(inner);

    expect(wrapped.name).toBe('com.example.fake');
    expect(wrapped.version).toBe('2.1.0');
    expect(wrapped.type).toBe('standard');
    expect(wrapped.dependencies).toEqual(['com.objectstack.engine.objectql']);
    expect(wrapped.optionalDependencies).toEqual(['com.example.optional']);
    expect(wrapped.requiresServices).toEqual(['manifest']);
    expect(wrapped.providesServices).toEqual(['example.thing']);
  });

  it('leaves constructor.name readable — `serve`\'s presence tests read it', () => {
    // A bound function reports `'bound FakePlugin'`, which would defeat every
    // `p?.constructor?.name === 'X'` check in the CLI, this module's own
    // PlatformObjectsPlugin de-dup included.
    expect(composeForDeclarations(new FakePlugin()).constructor.name).toBe('FakePlugin');
  });

  it('keeps `this` pointed at the target, so private state still resolves', async () => {
    class Private {
      #secret = 'kept';
      name = 'com.example.private';
      async init(): Promise<void> { /* nothing */ }
      read(): string { return this.#secret; }
    }
    expect(composeForDeclarations(new Private()).read()).toBe('kept');
  });

  // #21054 — host code does not run where the kernel contract says declaring
  // is over. The kernel-level half (real ObjectKernel, phases actually fired)
  // is in `schema-migration-plugins.declaration-boot-write-guard.test.ts`.
  it('hands init() a context that withholds kernel:bootstrapped / kernel:listening and forwards everything else', async () => {
    const registered: string[] = [];
    const kernelCtx = {
      hook: (name: string) => { registered.push(name); },
      getService: (name: string) => `service:${name}`,
    };
    let seen: any;
    const host = {
      name: 'com.example.hooks-from-init',
      async init(ctx: any): Promise<void> {
        seen = ctx;
        for (const phase of ['kernel:ready', 'kernel:bootstrapped', 'kernel:listening', 'kernel:shutdown', 'data:beforeInsert']) {
          ctx.hook(phase, async () => { /* never run here */ });
        }
      },
    };
    const lifecycle = createDeclarationBootLifecycle();

    await composeForDeclarations(host, lifecycle).init(kernelCtx as any);

    // Registration is the phase where declaring happens (`kernel:ready`), the
    // teardown of what init() opened, and anything that is not a boot phase.
    expect(registered).toEqual(['kernel:ready', 'kernel:shutdown', 'data:beforeInsert']);
    // Every other member is the kernel's own.
    expect(seen.getService('objectql')).toBe('service:objectql');
    expect(lifecycle.withheldHooks).toEqual([
      { plugin: 'com.example.hooks-from-init', phase: 'kernel:bootstrapped', count: 1 },
      { plugin: 'com.example.hooks-from-init', phase: 'kernel:listening', count: 1 },
    ]);
    expect(lifecycle.describe()).toContain(
      'did not register 2 host hook(s) on post-declaration phases '
      + '(com.example.hooks-from-init on kernel:bootstrapped, com.example.hooks-from-init on kernel:listening)',
    );
  });

  it('withholds them with no lifecycle to record into, and a quiet boot describes nothing', async () => {
    const registered: string[] = [];
    const host = {
      name: 'com.example.quiet',
      async init(ctx: any): Promise<void> { ctx.hook('kernel:bootstrapped', async () => {}); },
    };
    await composeForDeclarations(host).init({ hook: (n: string) => { registered.push(n); } } as any);
    expect(registered).toEqual([]);

    // Nothing withheld ⇒ no note, so a host with no such hook renders as before.
    expect(createDeclarationBootLifecycle().describe()).toBeNull();
  });
});

describe('buildSchemaMigrationPlugins', () => {
  it('composes NOTHING with neither a host config nor an artifact app', async () => {
    // The five-table baseline is the honest answer where there is no deployment
    // to mirror, and this early return is what keeps that run byte-identical.
    const out = await buildSchemaMigrationPlugins({ basePlugins: [], cwd: tempProject() });
    expect(out.plugins).toEqual([]);
    expect(out.notes).toEqual([]);
    expect(out.hostConfigPath).toBeNull();
    expect(out.hostConfigLoaded).toBe(false);
    // [#22580] …and it says so: there is no deployment here to mirror.
    expect(out.servedBoot).toEqual({ mirrored: false, reason: 'nothing-to-compose' });
  });

  it('composes the platform floor once an artifact app is present, and not twice', async () => {
    const artifactApp = { type: 'app', name: 'plugin.app.demo' };
    const out = await buildSchemaMigrationPlugins({
      basePlugins: [artifactApp],
      cwd: tempProject(),
    });
    // The write guard leads every composed list (#13332) — see the ordering
    // assertion in the host-config case below for why the position matters.
    expect(out.plugins.map((p: any) => p?.name)).toEqual([
      WRITE_GUARD,
      'com.objectstack.platform-objects',
    ]);

    // A host that already brought one gets nothing added — `serve` 5c's rule.
    const already = await buildSchemaMigrationPlugins({
      basePlugins: [artifactApp, { name: 'com.objectstack.platform-objects' }],
      cwd: tempProject(),
    });
    expect(already.plugins.map((p: any) => p?.name)).toEqual([WRITE_GUARD]);
  });

  it('composes a host config\'s plugins for their declarations only', async () => {
    const dir = tempProject();
    writeFileSync(
      join(dir, 'objectstack.config.ts'),
      [
        'class DemoPlugin {',
        "  name = 'com.example.demo';",
        '  async init() {}',
        '  async start() { throw new Error(\'start must not run under os migrate\'); }',
        '}',
        'export default { plugins: [new DemoPlugin()] };',
        '',
      ].join('\n'),
    );

    const out = await buildSchemaMigrationPlugins({ basePlugins: [], cwd: dir });
    expect(out.hostConfigPath).toBe(join(dir, 'objectstack.config.ts'));
    expect(out.hostConfigLoaded).toBe(true);
    // The write guard, the host plugin, then the platform floor — and the
    // guard's POSITION is load-bearing, not cosmetic (#13332):
    // `resolvePluginOrder` is a DFS in registration order, so a host `init()`
    // that writes directly is only refused if the guard's `init()` already
    // ran. Composed last, it would arm after the write it exists to refuse.
    expect(out.plugins.map((p: any) => p?.name)).toEqual([
      WRITE_GUARD,
      'com.example.demo',
      'com.objectstack.platform-objects',
    ]);

    const demo = out.plugins.find((p: any) => p?.name === 'com.example.demo') as any;
    expect(demo, 'the host plugin must be composed').toBeDefined();
    await expect(demo.init()).resolves.toBeUndefined();
    // The suppression is the whole point: the config's own `start` throws, and
    // reaching it would be the measured defect (a dry run that writes).
    await expect(demo.start()).resolves.toBeUndefined();

    expect(out.notes.join(' ')).toContain('declarations only');
  });

  it('[#22371] --dev composes the config\'s devPlugins, as `serve --dev` registers them — and its auth gate reads them', async () => {
    const dir = tempProject();
    writeFileSync(
      join(dir, 'objectstack.config.ts'),
      [
        "class DemoPlugin { name = 'com.example.demo'; async init() {} }",
        // A dev-only plugin under the name `serve`'s auth gate looks for: present,
        // the stack supplies its own AuthPlugin and the platform composes none.
        "class DevAuth { name = 'com.objectstack.auth'; async init() {} }",
        'export default { plugins: [new DemoPlugin()], devPlugins: [new DevAuth()] };',
        '',
      ].join('\n'),
    );

    const plain = await buildSchemaMigrationPlugins({ basePlugins: [], cwd: dir, authGatedSecurity: {} });
    expect(plain.plugins.map((p: any) => p?.name)).not.toContain('com.objectstack.auth');
    expect(plain.securityPlugin).not.toEqual({ composed: false, reason: 'stack-supplies-auth' });

    const dev = await buildSchemaMigrationPlugins({
      basePlugins: [], cwd: dir, authGatedSecurity: {}, serveFlags: { dev: true },
    });
    expect(dev.plugins.map((p: any) => p?.name)).toEqual([
      WRITE_GUARD,
      'com.example.demo',
      'com.objectstack.auth',
      'com.objectstack.platform-objects',
    ]);
    expect(dev.securityPlugin).toEqual({ composed: false, reason: 'stack-supplies-auth' });
    expect(dev.notes.join(' ')).toContain('2 plugin(s) (1 of them its devPlugins, as under --dev)');
  }, 60_000);

  it('reports a config it could not load rather than pretending it composed one', async () => {
    const dir = tempProject();
    writeFileSync(
      join(dir, 'objectstack.config.ts'),
      "throw new Error('fixture: OS_SOME_SECRET is required');\n",
    );

    const out = await buildSchemaMigrationPlugins({ basePlugins: [], cwd: dir });

    // The composition still COMPLETES — the reduced set is composed and
    // returned. What changed with #12953 is the verdict the COMMANDS draw from
    // it (a non-zero exit), not whether this function throws.
    expect(out.hostConfigPath).toBe(join(dir, 'objectstack.config.ts'));
    // …and it must be DISTINGUISHABLE. `managedTables` alone cannot say this:
    // the platform floor still lands, so the count rises either way.
    expect(out.hostConfigLoaded).toBe(false);
    const said = out.notes.join(' ');
    expect(said).toContain('could not be loaded');
    expect(said).toContain('UNMEASURED');
    // [#12953] The underlying failure, carried structurally so the refusal can
    // NAME it rather than re-parsing the prose above.
    expect(out.hostConfigError).toContain('OS_SOME_SECRET is required');
  });

  it('leaves hostConfigError null when there is no host config at all', async () => {
    const none = await buildSchemaMigrationPlugins({ basePlugins: [], cwd: tempProject() });
    expect(none.hostConfigError).toBeNull();
  });

  it('leaves hostConfigError null when the host config LOADS', async () => {
    const dir = tempProject();
    writeFileSync(join(dir, 'objectstack.config.ts'), 'export default { objects: [] };\n');
    const loaded = await buildSchemaMigrationPlugins({ basePlugins: [], cwd: dir });
    expect(loaded.hostConfigLoaded).toBe(true);
    expect(loaded.hostConfigError).toBeNull();
    // Loading a real config runs `bundle-require`/esbuild — well past the 5 s
    // default on a cold, shared box.
  }, 60_000);

  /** A config whose plugins carry the connectors' hard-dependency shape (#21732). */
  function requiresConfig(opts: { requires: string[]; dependsOn: string; extraPlugin?: string }): string {
    const dir = tempProject();
    writeFileSync(
      join(dir, 'objectstack.config.ts'),
      [
        'class DependentPlugin {',
        "  name = 'com.example.os21732.connector';",
        `  dependencies = [${JSON.stringify(opts.dependsOn)}];`,
        '  async init() {}',
        '}',
        opts.extraPlugin ?? '',
        `export default { requires: ${JSON.stringify(opts.requires)}, plugins: [`,
        `  new DependentPlugin(),${opts.extraPlugin ? ' new ExplicitProvider(),' : ''}`,
        '] };',
        '',
      ].join('\n'),
    );
    return dir;
  }

  it('composes the requires-supplied provider a host plugin hard-depends on, inert (#21732)', async () => {
    // The blank template's and the showcase's shape: a connector in `plugins`
    // declaring `dependencies = ['com.objectstack.service-automation']`, and
    // `automation` asked for only through `requires`. Without the provider the
    // kernel refuses to order the boot at all.
    const dir = requiresConfig({ requires: ['automation', 'triggers'], dependsOn: 'com.objectstack.service-automation' });
    const out = await buildSchemaMigrationPlugins({ basePlugins: [], cwd: dir });

    expect(out.hostConfigLoaded).toBe(true);
    expect(out.plugins.map((p: any) => p?.name)).toEqual([
      WRITE_GUARD,
      'com.example.os21732.connector',
      'com.objectstack.platform-objects',
      'com.objectstack.service-automation',
    ]);
    const automation = out.plugins.at(-1) as any;
    // `serve`'s provider, not a stand-in: the same class the token resolves to.
    expect(automation.constructor.name).toBe('AutomationServicePlugin');
    // Inert — the engine comes up and nothing is armed — and anchored where
    // `serve` anchors it.
    expect(automation.options).toEqual({ armRuntime: false, packageRoot: dir });
    // Only the provider the kernel cannot order without: `triggers` is
    // declared too and arms record/schedule triggers, so it is not composed.
    expect(out.plugins.some((p: any) => p?.constructor?.name === 'RecordChangeTriggerPlugin')).toBe(false);
    expect(out.notes.join(' ')).toContain(
      "Composed AutomationServicePlugin for `requires: ['automation']` — 'com.example.os21732.connector' depends on it",
    );
  }, 60_000);

  it('control: a declared requires token NOTHING depends on composes nothing (#21732)', async () => {
    const dir = tempProject();
    writeFileSync(join(dir, 'objectstack.config.ts'), "export default { requires: ['automation'], plugins: [] };\n");
    const out = await buildSchemaMigrationPlugins({ basePlugins: [], cwd: dir });
    expect(out.plugins.map((p: any) => p?.name)).toEqual([WRITE_GUARD, 'com.objectstack.platform-objects']);
  }, 60_000);

  it('an explicit provider in plugins wins, as under serve — never a second instance (#21732)', async () => {
    const dir = requiresConfig({
      requires: ['automation'],
      dependsOn: 'com.objectstack.service-automation',
      extraPlugin: "class ExplicitProvider { name = 'com.objectstack.service-automation'; async init() {} }",
    });
    const out = await buildSchemaMigrationPlugins({ basePlugins: [], cwd: dir });
    expect(out.plugins.filter((p: any) => p?.name === 'com.objectstack.service-automation')).toHaveLength(1);
    expect(out.plugins.some((p: any) => p?.constructor?.name === 'AutomationServicePlugin')).toBe(false);
  }, 60_000);

  it('a dependency no requires token supplies is left to the kernel, as under serve (#21732)', async () => {
    // Without `automation` in `requires`, `os serve` mounts no provider and
    // refuses this config the same way; this boot does not invent one.
    const dir = requiresConfig({ requires: [], dependsOn: 'com.objectstack.service-automation' });
    const out = await buildSchemaMigrationPlugins({ basePlugins: [], cwd: dir });
    expect(out.plugins.some((p: any) => p?.name === 'com.objectstack.service-automation')).toBe(false);
  }, 60_000);

  it('refuses, by name, a provider the lookup resolves but no declaration posture covers (#21732)', async () => {
    // `job` is on the always-on slate `serve` appends, so the lookup finds its
    // provider — and its `start()` schedules work, which a dry run must not
    // boot with a posture nobody measured.
    const dir = requiresConfig({ requires: [], dependsOn: 'com.objectstack.service.job' });
    await expect(buildSchemaMigrationPlugins({ basePlugins: [], cwd: dir })).rejects.toThrow(
      /'com\.example\.os21732\.connector' depends on 'com\.objectstack\.service\.job'.*no declaration posture for 'job'/,
    );
  }, 60_000);

  it('composes the config\'s app WITHOUT its onEnable, and the lifecycle names it (#21054)', async () => {
    // `examples/app-crm`'s shape: a stack with metadata, and a named
    // `onEnable` export beside it. The AppPlugin this composition builds is
    // the one door that hook reaches a declaration boot through.
    const dir = tempProject();
    const flag = `__os21054OnEnableRan_${Date.now()}`;
    writeFileSync(
      join(dir, 'objectstack.config.ts'),
      [
        'export default {',
        "  manifest: { id: 'com.example.os21054unit', name: 'onEnable withheld', version: '0.0.0', type: 'app' },",
        "  objects: [{ name: 'os21054_thing', fields: { name: { type: 'text' } } }],",
        '};',
        `export const onEnable = async () => { (globalThis as any)[${JSON.stringify(flag)}] = true; };`,
        '',
      ].join('\n'),
    );

    const out = await buildSchemaMigrationPlugins({ basePlugins: [], cwd: dir, skipSeedData: true });
    const app = out.plugins.find((p: any) => p?.name === 'plugin.app.com.example.os21054unit') as any;
    expect(app, 'the config-derived AppPlugin must be composed').toBeDefined();

    // Drive its Phase 2 the way the kernel would, over a minimal context.
    const noop = () => { /* logged */ };
    await app.start({
      getService: () => ({ registry: {} }),
      hook: noop,
      trigger: async () => { /* none */ },
      logger: { info: noop, warn: noop, error: noop, debug: noop },
    });

    expect((globalThis as any)[flag]).toBeUndefined();
    expect(app.onEnableWithheld).toBe(true);
    expect(out.lifecycle?.withheldOnEnable).toEqual(['plugin.app.com.example.os21054unit']);
    expect(out.lifecycle?.describe()).toContain(
      'did not execute runtime.onEnable of plugin.app.com.example.os21054unit',
    );
  }, 60_000);
});

/**
 * #12953 — the predicate behind the non-zero exit, in all three directions.
 *
 * Maintainer ruling 2026-08-29 (verbatim 「同意」): a host config that EXISTS
 * and could not be loaded makes `os migrate plan` / `apply` exit non-zero,
 * because a green exit over an UNMEASURED partial metadata set is the
 * false-green a migration tool must never emit. The ruling pinned the OTHER
 * two directions just as hard — config absent, and config loadable, both keep
 * today's behaviour — so all three are pinned here.
 *
 * ⚠️ The trap this file exists to hold: `hostConfigLoaded` is `false` on the
 * config-ABSENT shape too (nothing loaded, because there was nothing to load).
 * A predicate written as `!hostConfigLoaded` therefore turns the untouched
 * population red, and every assertion about direction 1 still passes while it
 * does. The second case below is the one that fails if anyone writes it that
 * way.
 *
 * The exit STATUS itself is pinned over a real child process in
 * `packages/cli/test/migrate-unloadable-host-config-exit.e2e.test.ts` — a
 * `process.exitCode` set inside a vitest worker is not an exit status.
 */
describe('describeUnloadableHostConfig (#12953)', () => {
  function composition(over: Partial<SchemaMigrationComposition>): SchemaMigrationComposition {
    return {
      plugins: [], hostConfigPath: null, hostConfigLoaded: false, hostConfigError: null,
      servedBoot: { mirrored: false, reason: 'nothing-to-compose' }, notes: [], coverage: null, ...over,
    };
  }

  it('direction 1 — config PRESENT and unloadable: names the config, the cause and the remedy', () => {
    const said = describeUnloadableHostConfig(composition({
      hostConfigPath: '/srv/app/objectstack.config.ts',
      hostConfigLoaded: false,
      hostConfigError: 'Missing required environment variable AUTH_SECRET',
    }));

    expect(said).not.toBeNull();
    // The three things the ruling requires the error to name.
    expect(said).toContain('/srv/app/objectstack.config.ts');
    expect(said).toContain('Missing required environment variable AUTH_SECRET');
    expect(said).toMatch(/Remedy:/);
    // And that it is a FAILURE, not another warning — the whole point.
    expect(said).toContain('UNMEASURED');
  });

  it('direction 2 — config ABSENT: null, even though hostConfigLoaded is false', () => {
    // `hostConfigPath === null` with `hostConfigLoaded === false` is the
    // untouched population. If this ever answers non-null, every project with
    // no config starts failing `os migrate plan`.
    expect(describeUnloadableHostConfig(composition({
      hostConfigPath: null, hostConfigLoaded: false,
    }))).toBeNull();
  });

  it('direction 3 — config PRESENT and loadable: null', () => {
    expect(describeUnloadableHostConfig(composition({
      hostConfigPath: '/srv/app/objectstack.config.ts', hostConfigLoaded: true,
    }))).toBeNull();
  });

  it('still names something when the load threw without a message', () => {
    const said = describeUnloadableHostConfig(composition({
      hostConfigPath: '/srv/app/objectstack.config.mjs', hostConfigLoaded: false,
      hostConfigError: null,
    }));
    expect(said).toContain('/srv/app/objectstack.config.mjs');
    expect(said).toContain('the load threw without a message');
  });
});

/**
 * #13118 — the MUTATING command additionally says it wrote nothing.
 *
 * Maintainer ruling 2026-08-29, verbatim 「同意」, option 2: `os migrate apply`
 * refuses on the unloadable-config path WITHOUT touching the database, and the
 * refusal must say so — "an operator reading it must not have to guess whether
 * the database was touched".
 *
 * The zero-DDL behaviour itself is pinned over a real child process and a real
 * `sqlite_master` read in
 * `packages/cli/test/migrate-apply-refuses-before-ddl.e2e.test.ts`; this file
 * owns the WORDING, and the two things the option must not do:
 *
 *  • it must not leak into `os migrate plan`, whose message the ruling pinned
 *    unchanged (`plan` 行为不变) — so the default spelling is byte-identical to
 *    the #12953 text;
 *  • it must not widen the predicate. An option that made the untouched
 *    populations answer non-null would turn every config-less and every
 *    healthy project red, and direction 1 would keep passing while it did.
 */
describe('describeUnloadableHostConfig — the no-DDL notice (#13118)', () => {
  function composition(over: Partial<SchemaMigrationComposition>): SchemaMigrationComposition {
    return {
      plugins: [], hostConfigPath: null, hostConfigLoaded: false, hostConfigError: null,
      servedBoot: { mirrored: false, reason: 'nothing-to-compose' }, notes: [], coverage: null, ...over,
    };
  }

  const unloadable = composition({
    hostConfigPath: '/srv/app/objectstack.config.ts',
    hostConfigLoaded: false,
    hostConfigError: 'Missing required environment variable AUTH_SECRET',
  });

  it('states that no DDL ran when the caller asserts it', () => {
    const said = describeUnloadableHostConfig(unloadable, { noDdlExecuted: true });
    expect(said).toContain(NO_DDL_EXECUTED_NOTICE.trim());
    // ⭐ And it is an ADDITION, not a replacement: the ruling said to REUSE the
    // #12953 wording and add to it, so every element that ruling required is
    // still there.
    expect(said).toContain('/srv/app/objectstack.config.ts');
    expect(said).toContain('Missing required environment variable AUTH_SECRET');
    expect(said).toContain('UNMEASURED');
    expect(said).toMatch(/Remedy:/);
  });

  it("says nothing about DDL by default — `plan`'s message is byte-identical to #12953's", () => {
    // The default spelling and the explicit-false spelling are the same
    // string, and neither carries the notice. `plan` passes no options at all,
    // so this is the exact text it emits.
    const byDefault = describeUnloadableHostConfig(unloadable);
    expect(byDefault).not.toContain('NO DDL');
    expect(byDefault).toBe(describeUnloadableHostConfig(unloadable, {}));
    expect(byDefault).toBe(describeUnloadableHostConfig(unloadable, { noDdlExecuted: false }));
  });

  it('the notice is the only difference the option makes', () => {
    // Written as a subtraction rather than as a second copy of the sentence:
    // a test that re-spells the message is a test that stops holding it.
    const withNotice = describeUnloadableHostConfig(unloadable, { noDdlExecuted: true })!;
    expect(withNotice.replace(NO_DDL_EXECUTED_NOTICE, '')).toBe(
      describeUnloadableHostConfig(unloadable),
    );
  });

  it('⛔ does not widen the predicate — the untouched populations stay null', () => {
    // Both with the option set: an option that could turn "no config" or
    // "config loads fine" into a refusal is the failure #12953 already named,
    // and direction 1 above passes identically while it happens.
    expect(describeUnloadableHostConfig(
      composition({ hostConfigPath: null, hostConfigLoaded: false }),
      { noDdlExecuted: true },
    )).toBeNull();
    expect(describeUnloadableHostConfig(
      composition({ hostConfigPath: '/srv/app/objectstack.config.ts', hostConfigLoaded: true }),
      { noDdlExecuted: true },
    )).toBeNull();
  });
});

/**
 * #13028 — the plan reports its own BOUNDARY.
 *
 * The card's measurement: 36 host plugins composed on ObjectOS Cloud's
 * staging control plane, ~80 `sys_*` tables declared, **8** examined, and every
 * consumer-visible signal green — the config loaded, the composition printed a
 * healthy note, the plan named real tables. A coverage gate reading
 * `managedTables` passed over a plan that had not looked at most of the
 * deployment.
 *
 * These cases pin the discriminator that gate needed. They use engine doubles
 * rather than a boot: the integration file owns "does a real composed boot now
 * reach the driver", and what is isolated here is the REPORT — which is the
 * half that has to stay honest even when the coverage does not.
 */
describe('measureComposedCoverage (#13028)', () => {
  /**
   * A driver double. `syncSchema` is the method `engine.syncObjectSchema()`
   * requires and `SqlDriver` implements — its presence is what separates a SQL
   * driver from one that cannot register a managed schema at all.
   */
  const driverDouble = (name: string) => ({ name, syncSchema: async () => undefined });

  /** An engine double: a registry, driver resolution, and the sync entry point. */
  const engineDouble = (opts: {
    objects: Array<{ name: string; external?: unknown }>;
    driverFor: (name: string) => unknown;
    sync?: (name: string) => Promise<void>;
  }) => ({
    registry: { getAllObjects: () => opts.objects },
    getDriverForObject: opts.driverFor,
    syncObjectSchema: opts.sync ?? (async () => undefined),
  });

  const kernelWith = (engine: unknown) => ({
    getService: (slot: string) => (slot === 'objectql' ? engine : undefined),
  });

  it('reports full coverage when every declared object lands on the diffed driver', async () => {
    const driver = driverDouble('control');
    const synced: string[] = [];
    const engine = engineDouble({
      objects: [{ name: 'sys_position' }, { name: 'sys_permission_set' }],
      driverFor: () => driver,
      sync: async (n) => { synced.push(n); },
    });

    const out = await measureComposedCoverage(kernelWith(engine), [driver], true);

    expect(synced).toEqual(['sys_position', 'sys_permission_set']);
    expect(out.coverage).toMatchObject({
      registeredObjects: 2,
      examinedObjects: 2,
      unexaminedObjects: 0,
    });
    // Silence is the point: a plan that examined everything must render
    // byte-identically to one from before this existed.
    expect(out.notes).toEqual([]);
  });

  it('names the shortfall — and its reason — when objects sit on ANOTHER driver', async () => {
    // The measured cloud shape: a composed host brings its own engine/driver
    // pair, `findSqlDriver()` resolves one driver, and part of the declared set
    // is bound somewhere the plan will never diff.
    const planned = driverDouble('control');
    const elsewhere = driverDouble('tenant');
    const engine = engineDouble({
      objects: [{ name: 'sys_notification' }, { name: 'sys_position' }, { name: 'sys_user' }],
      driverFor: (n) => (n === 'sys_notification' ? planned : elsewhere),
    });

    const out = await measureComposedCoverage(kernelWith(engine), [planned], true);

    expect(out.coverage).toMatchObject({
      registeredObjects: 3,
      examinedObjects: 1,
      unexaminedObjects: 2,
    });
    expect(out.coverage.reasons.otherDriver).toBe(2);
    const said = out.notes.join(' ');
    expect(said).toContain('1 of 3 declared object(s) are in the diffed set');
    expect(said).toContain('2 bound to a different datasource');
    // The sentence a consumer gate and an operator both need: an empty result
    // over the rest is not a pass.
    expect(said).toContain('PARTIAL');
    expect(said).toContain('UNMEASURED');
  });

  it('[#22579] examines an object on ANY planned driver — the telemetry sibling is diffed, not "elsewhere"', async () => {
    // A development boot keeps lifecycle-classed objects on the `telemetry`
    // sibling; the plan diffs both, so neither half is a shortfall. A third
    // driver the plan does not diff still is.
    const primary = driverDouble('primary');
    const telemetry = driverDouble('telemetry');
    const elsewhere = driverDouble('tenant');
    const synced: string[] = [];
    const engine = engineDouble({
      objects: [{ name: 'sys_position' }, { name: 'sys_audit_log' }, { name: 'tenant_row' }],
      driverFor: (n) => (n === 'sys_position' ? primary : n === 'sys_audit_log' ? telemetry : elsewhere),
      sync: async (n) => { synced.push(n); },
    });

    const out = await measureComposedCoverage(kernelWith(engine), [primary, telemetry], true);

    expect(synced).toEqual(['sys_position', 'sys_audit_log']);
    expect(out.coverage).toMatchObject({ registeredObjects: 3, examinedObjects: 2, unexaminedObjects: 1 });
    expect(out.coverage.reasons.otherDriver).toBe(1);
  });

  it('counts federated, unbound and unsupported objects apart from one another', async () => {
    const planned = driverDouble('control');
    const engine = engineDouble({
      objects: [
        { name: 'sys_position' },
        { name: 'remote_customer', external: { remoteName: 'customers' } },
        { name: 'orphan' },
      ],
      driverFor: (n) => (n === 'sys_position' ? planned : undefined),
    });

    const out = await measureComposedCoverage(kernelWith(engine), [planned], true);

    expect(out.coverage.reasons).toMatchObject({ federated: 1, unbound: 1, otherDriver: 0 });
    const said = out.notes.join(' ');
    expect(said).toContain('1 federated (no managed table)');
    expect(said).toContain('1 bound to no driver');
  });

  it('reports a REFUSING driver as a shortfall, quoting it', async () => {
    const planned = driverDouble('control');
    const engine = engineDouble({
      objects: [{ name: 'sys_position' }],
      driverFor: () => planned,
      sync: async () => { throw new Error('pool is closed'); },
    });

    const out = await measureComposedCoverage(kernelWith(engine), [planned], true);

    expect(out.coverage.examinedObjects).toBe(0);
    expect(out.coverage.reasons.failed).toBe(1);
    const said = out.notes.join(' ');
    expect(said).toContain('REFUSED schema registration for 1 object(s)');
    expect(said).toContain('pool is closed');
  });

  it('says the registry was UNREADABLE rather than answering "zero objects"', async () => {
    // #9285's contract, one layer out: "the registry holds nothing" and "the
    // registry could not be read" have opposite consequences, and only the
    // first is a truthful reason to report full coverage over an empty set.
    const out = await measureComposedCoverage(kernelWith({ registry: {} }), [driverDouble('control')], true);

    expect(out.coverage.registeredObjects).toBe(0);
    const said = out.notes.join(' ');
    expect(said).toContain('no readable ObjectQL registry');
    expect(said).toContain('UNMEASURED coverage, not full coverage');
  });

  it('REFUSES to bind on a boot that did not defer DDL — that call would create tables', async () => {
    // The guard that keeps this pass from turning a dry run into a migration:
    // `syncObjectSchema` takes the DDL path when the driver is not deferring,
    // so a non-deferred boot reports UNMEASURED instead of syncing.
    const planned = driverDouble('control');
    let synced = 0;
    const engine = engineDouble({
      objects: [{ name: 'sys_position' }],
      driverFor: () => planned,
      sync: async () => { synced++; },
    });

    const out = await measureComposedCoverage(kernelWith(engine), [planned], false);

    expect(synced).toBe(0);
    expect(out.notes.join(' ')).toContain('did not defer schema DDL');
    expect(out.notes.join(' ')).toContain('UNMEASURED');
  });

  it('[#23816] on a boot that SKIPPED schema sync, binds each object DDL-free and never syncs', async () => {
    // The Turso REMOTE primary cannot defer DDL, so the organization-ownership
    // ceremony boots it with schema sync skipped. The composed host's objects
    // still have to reach the driver for its drift report, and the one binding
    // that runs no DDL is `registerObjectMetadata`, the engine's own skip-sync
    // pass. `syncObjectSchema` would take the DDL path there.
    const registered: string[] = [];
    const planned = {
      ...driverDouble('remote'),
      registerObjectMetadata: (objects: Array<{ name: string }>) => {
        for (const o of objects) registered.push(o.name);
      },
    };
    const withoutRegistration = driverDouble('older');
    let synced = 0;
    const engine = engineDouble({
      objects: [{ name: 'sys_position' }, { name: 'sys_job' }, { name: 'legacy_row' }],
      driverFor: (n) => (n === 'legacy_row' ? withoutRegistration : planned),
      sync: async () => { synced++; },
    });

    const out = await measureComposedCoverage(kernelWith(engine), [planned, withoutRegistration], false, { ddlFree: true });

    expect(synced).toBe(0);
    expect(registered).toEqual(['sys_position', 'sys_job']);
    expect(out.coverage).toMatchObject({ registeredObjects: 3, examinedObjects: 2, unexaminedObjects: 1 });
    expect(out.coverage.reasons.unsupported).toBe(1);
    expect(out.notes.join(' ')).not.toContain('did not defer schema DDL');
  });
});

/**
 * A disabled package's `objectExtensions` are withheld from the SERVED object
 * and kept at the storage layer. The DDL-free binding (`OS_SKIP_SCHEMA_SYNC`)
 * installs each object it reads as the driver's managed field set, which is
 * what the drift report diffs the live table against, so it must read the
 * storage fold: on the served one, a column a disable only hides is reported
 * as an orphan to drop. The one case in this file that reaches a real driver,
 * because the answer at stake is that driver's own drift report.
 */
describe('measureComposedCoverage, DDL-free, with a disabled package\'s extension', () => {
  const APP = 'com.qa.migrate.app';
  const MODULE = 'com.qa.migrate.orders';
  const OBJECT = 'qm_account';
  let dir: string | undefined;
  const drivers: SqlDriver[] = [];
  afterEach(async () => {
    while (drivers.length) await drivers.pop()!.disconnect().catch(() => {});
    if (dir) rmSync(dir, { recursive: true, force: true });
    dir = undefined;
  });

  const sqlDriver = (file: string): SqlDriver => {
    const driver = new SqlDriver({ client: 'better-sqlite3', connection: { filename: file }, useNullAsDefault: true });
    (driver as any).logger = { debug() {}, info() {}, warn() {}, error() {} };
    drivers.push(driver);
    return driver;
  };

  it('binds the column the disable hides, so the drift report proposes no drop of it and the value stays', async () => {
    const registry = new SchemaRegistry({ multiTenant: false });
    (registry as any).logLevel = 'silent';
    registry.installPackage({ id: APP, name: APP, version: '1.0.0', type: 'app', namespace: 'qm' } as any, 'code');
    registry.installPackage({ id: MODULE, name: MODULE, version: '1.0.0', type: 'module', namespace: 'qm', dependencies: { [APP]: '^1.0.0' } } as any, 'code');
    registry.registerObject({ name: OBJECT, fields: { name: { name: 'name', type: 'text' } } } as any, APP, undefined, 'own');
    registry.registerObject({ name: OBJECT, fields: { qm_credit: { name: 'qm_credit', type: 'number' } } } as any, MODULE, undefined, 'extend');

    // The table as a boot with the module enabled created it, holding a value.
    dir = mkdtempSync(join(tmpdir(), 'os-migrate-disabled-ext-'));
    const file = join(dir, 'data.db');
    const first = sqlDriver(file);
    await first.initObjects([registry.getStorageObject(OBJECT) as any]);
    await (first as any).knex(OBJECT).insert({ id: 'a1', name: 'acme', qm_credit: 500, organization_id: 'org_a' });
    await first.disconnect();
    drivers.pop();

    registry.disablePackage(MODULE);
    expect(Object.keys(registry.getObject(OBJECT)?.fields ?? {}), 'precondition: the served object withholds it').not.toContain('qm_credit');

    const driver = sqlDriver(file);
    const engine = { registry, getDriverForObject: () => driver, syncObjectSchema: async () => { throw new Error('DDL on a DDL-free plan'); } };
    const kernel = { getService: (slot: string) => (slot === 'objectql' ? engine : undefined) };
    const out = await measureComposedCoverage(kernel, [driver], false, { ddlFree: true });
    expect(out.coverage).toMatchObject({ registeredObjects: 1, examinedObjects: 1 });

    const drift = (await driver.detectManagedDrift()).map((d: any) => `${d.op?.type}:${d.op?.column ?? d.op?.indexName ?? ''}`);
    expect(drift.filter((op) => op.includes('qm_credit'))).toEqual([]);
    expect(await (driver as any).knex(OBJECT).where({ id: 'a1' }).first()).toMatchObject({ qm_credit: 500 });
  });
});

/**
 * [#22506] What `os migrate plan` / `apply` compose AROUND the stack
 * (`servedPlatform`): the auth family behind `serve`'s auth gate, the provider
 * of every capability `serve` mounts, the REST API plugin — each for its
 * declarations only — plus the entry rule and the pinyin stamp the config path
 * shares with `serve`. The boot-level proof is
 * `commands/migrate/plan.boot-parity.integration.test.ts`; these cases pin each
 * decision on its own.
 */
describe('servedPlatform (#22506)', () => {
  const ENV_KEYS = ['OS_AUTH_SECRET', 'AUTH_SECRET', 'BETTER_AUTH_SECRET', 'NODE_ENV', 'OS_SEARCH_PINYIN_ENABLED'] as const;
  const saved: Partial<Record<(typeof ENV_KEYS)[number], string | undefined>> = {};
  beforeEach(() => {
    for (const key of ENV_KEYS) saved[key] = process.env[key];
    for (const key of ['OS_AUTH_SECRET', 'AUTH_SECRET', 'BETTER_AUTH_SECRET', 'OS_SEARCH_PINYIN_ENABLED'] as const) {
      delete process.env[key];
    }
    process.env.NODE_ENV = 'production';
  });
  afterEach(() => {
    for (const key of ENV_KEYS) {
      if (saved[key] === undefined) delete process.env[key];
      else process.env[key] = saved[key];
    }
  });

  const SECRET = 'os22506-unit-secret-at-least-32-characters';
  const AUTH_FAMILY = ['com.objectstack.auth.identity-objects', 'com.objectstack.security', 'com.objectstack.audit'];

  function project(config: string): string {
    const dir = tempProject();
    writeFileSync(join(dir, 'objectstack.config.ts'), config);
    return dir;
  }
  const APP = [
    'export default {',
    "  manifest: { id: 'com.example.os22506unit', name: 'served platform', version: '0.0.0', type: 'app' },",
    "  requires: ['auth'],",
    "  objects: [{ name: 'os22506_thing', fields: { title: { type: 'text' } } }],",
    '};',
    '',
  ].join('\n');

  it('composes the auth family behind the gate, ahead of the host plugins — plugin-auth\'s objects through its declaration twin', async () => {
    process.env.OS_AUTH_SECRET = SECRET;
    const out = await buildSchemaMigrationPlugins({ basePlugins: [], cwd: project(APP), servedPlatform: {} });
    const names = out.plugins.map((p: any) => p?.name);
    // Where `serve` registers the family: right behind the write guard, so a
    // config's own instance of one of these names would supersede it.
    expect(names.slice(0, 4)).toEqual([WRITE_GUARD, ...AUTH_FAMILY]);
    // No AuthPlugin: this boot signs nobody in and constructs no auth manager.
    expect(names).not.toContain('com.objectstack.auth');
    expect(out.notes.join(' ')).toContain('Composed the auth family `os serve` composes behind its auth gate');
  }, 60_000);

  it('composes the provider of every capability `serve` mounts — `requires` and the always-on slate — and the REST API plugin', async () => {
    process.env.OS_AUTH_SECRET = SECRET;
    const out = await buildSchemaMigrationPlugins({ basePlugins: [], cwd: project(APP), servedPlatform: {} });
    const ctors = out.plugins.map((p: any) => p?.constructor?.name);
    for (const provider of [
      'QueueServicePlugin', 'JobServicePlugin', 'CacheServicePlugin', 'SettingsServicePlugin', 'EmailServicePlugin',
      'StorageServicePlugin', 'SmsServicePlugin', 'SharingServicePlugin', 'MessagingServicePlugin',
      'AnalyticsServicePlugin', 'PackageServicePlugin',
    ]) {
      expect(ctors, provider).toContain(provider);
    }
    expect(out.plugins.map((p: any) => p?.name)).toContain('com.objectstack.rest.api');
  }, 60_000);

  it('[ADR-0161 K8 item 12] a stack that ships a knowledge_source and lists no `knowledge` composes the knowledge service, as `serve` mounts it; without one it does not', async () => {
    const withSource = project([
      'export default {',
      "  manifest: { id: 'com.example.os37306unit', name: 'item mount', version: '0.0.0', type: 'app' },",
      "  objects: [{ name: 'os37306_note', fields: { title: { type: 'text' } } }],",
      "  knowledgeSources: [{ name: 'notes', label: 'Notes', source: { kind: 'object', object: 'os37306_note', content: ['title'] } }],",
      '};',
      '',
    ].join('\n'));
    const out = await buildSchemaMigrationPlugins({ basePlugins: [], cwd: withSource, servedPlatform: {} });
    expect(out.plugins.map((p: any) => p?.constructor?.name)).toContain('KnowledgeServicePlugin');

    const control = await buildSchemaMigrationPlugins({ basePlugins: [], cwd: project(APP), servedPlatform: {} });
    expect(control.plugins.map((p: any) => p?.constructor?.name)).not.toContain('KnowledgeServicePlugin');
  }, 60_000);

  it('a provider the host already supplies wins, as under `serve` — never a second instance', async () => {
    process.env.OS_AUTH_SECRET = SECRET;
    const dir = project([
      "class OwnQueue { name = 'com.objectstack.service.queue'; async init() {} }",
      'export default { plugins: [new OwnQueue()] };',
      '',
    ].join('\n'));
    const out = await buildSchemaMigrationPlugins({ basePlugins: [], cwd: dir, servedPlatform: {} });
    expect(out.plugins.filter((p: any) => p?.name === 'com.objectstack.service.queue')).toHaveLength(1);
    expect(out.plugins.some((p: any) => p?.constructor?.name === 'QueueServicePlugin')).toBe(false);
  }, 60_000);

  it('[#40004] composes the install-local door `serve` mounts on its air-gapped arm, for its declarations (`sys_unmanaged_copy`); a host\'s own door wins', async () => {
    const savedCloud = process.env.OS_CLOUD_URL;
    process.env.OS_CLOUD_URL = 'off';
    try {
      const out = await buildSchemaMigrationPlugins({ basePlugins: [], cwd: project(APP), servedPlatform: {} });
      const doors = out.plugins.filter((p: any) => p?.name === 'com.objectstack.runtime.marketplace-install-local');
      expect(doors.map((p: any) => p?.constructor?.name)).toEqual(['MarketplaceInstallLocalPlugin']);
      expect(out.notes.join(' ')).toContain('MarketplaceInstallLocalPlugin');

      const dir = project([
        "class OwnDoor { name = 'com.objectstack.runtime.marketplace-install-local'; async init() {} }",
        'export default { plugins: [new OwnDoor()] };',
        '',
      ].join('\n'));
      const host = await buildSchemaMigrationPlugins({ basePlugins: [], cwd: dir, servedPlatform: {} });
      const hostDoors = host.plugins.filter((p: any) => p?.name === 'com.objectstack.runtime.marketplace-install-local');
      expect(hostDoors).toHaveLength(1);
      expect(host.plugins.some((p: any) => p?.constructor?.name === 'MarketplaceInstallLocalPlugin')).toBe(false);
    } finally {
      if (savedCloud === undefined) delete process.env.OS_CLOUD_URL;
      else process.env.OS_CLOUD_URL = savedCloud;
    }
  }, 60_000);

  it('[#48201] composes the package-state store `serve` mounts, for its declarations (`sys_package_record`); a host\'s own store wins', async () => {
    const stores = (out: { plugins: unknown[] }) => out.plugins.filter((p: any) => p?.name === 'com.objectstack.package-state-store');
    const out = await buildSchemaMigrationPlugins({ basePlugins: [], cwd: project(APP), servedPlatform: {} });
    expect(stores(out).map((p: any) => p?.constructor?.name)).toEqual(['SharedPackageStatePlugin']);
    expect(out.notes.join(' ')).toContain('SharedPackageStatePlugin');

    const dir = project([
      "class OwnStore { name = 'com.objectstack.package-state-store'; async init() {} }",
      'export default { plugins: [new OwnStore()] };',
      '',
    ].join('\n'));
    const host = await buildSchemaMigrationPlugins({ basePlugins: [], cwd: dir, servedPlatform: {} });
    expect(stores(host)).toHaveLength(1);
    expect(host.plugins.some((p: any) => p?.constructor?.name === 'SharedPackageStatePlugin')).toBe(false);
  }, 60_000);

  it('no secret and not a development boot: no auth family, and the note names the command that composes it', async () => {
    const out = await buildSchemaMigrationPlugins({ basePlugins: [], cwd: project(APP), servedPlatform: {} });
    const names = out.plugins.map((p: any) => p?.name);
    for (const name of AUTH_FAMILY) expect(names).not.toContain(name);
    const said = out.notes.join(' ');
    expect(said).toContain('Did not compose the auth family');
    // [#22581] Both homes `os serve` reads the secret from, now that `os migrate` reads them too.
    expect(said).toContain('re-run with it exported or in the project\'s .env file');
  }, 60_000);

  it('a stack that mounts its own AuthPlugin gets no platform family', async () => {
    process.env.OS_AUTH_SECRET = SECRET;
    const dir = project([
      "class OwnAuth { name = 'com.objectstack.auth'; async init() {} }",
      'export default { plugins: [new OwnAuth()] };',
      '',
    ].join('\n'));
    const out = await buildSchemaMigrationPlugins({ basePlugins: [], cwd: dir, servedPlatform: {} });
    const names = out.plugins.map((p: any) => p?.name);
    for (const name of AUTH_FAMILY) expect(names).not.toContain(name);
    expect(out.notes.join(' ')).toContain('the stack mounts its own AuthPlugin');
  }, 60_000);

  it('a `plugins` bundle entry is wrapped into an AppPlugin, by `serve`\'s entry rule — not composed raw', async () => {
    const dir = project([
      'export default { plugins: [',
      "  { manifest: { id: 'com.example.os22506bundle', name: 'bundle', version: '0.0.0', type: 'app' },",
      "    objects: [{ name: 'os22506_bundled', fields: { title: { type: 'text' } } }] },",
      '] };',
      '',
    ].join('\n'));
    const out = await buildSchemaMigrationPlugins({ basePlugins: [], cwd: dir });
    const bundled = out.plugins.find((p: any) => p?.name === 'plugin.app.com.example.os22506bundle') as any;
    expect(bundled?.constructor?.name).toBe('AppPlugin');
  }, 60_000);

  it('a `plugins` entry that cannot be loaded makes the config unloadable, naming the entry', async () => {
    const dir = project("export default { plugins: ['@objectstack-fixture/os22506-absent'] };\n");
    const out = await buildSchemaMigrationPlugins({ basePlugins: [], cwd: dir });
    expect(out.hostConfigLoaded).toBe(false);
    expect(out.hostConfigError).toContain("its plugins[0] ('@objectstack-fixture/os22506-absent') could not be loaded");
  }, 60_000);

  it('stamps the config\'s pinyin-search decision, as `serve` does', async () => {
    const dir = project([
      'export default {',
      "  manifest: { id: 'com.example.os22506zh', name: 'zh locales', version: '0.0.0', type: 'app' },",
      "  objects: [{ name: 'os22506_zh', fields: { title: { type: 'text' } } }],",
      "  i18n: { defaultLocale: 'en', supportedLocales: ['en', 'zh-CN'] },",
      '};',
      '',
    ].join('\n'));
    const out = await buildSchemaMigrationPlugins({ basePlugins: [], cwd: dir });
    expect(out.hostConfigLoaded).toBe(true);
    expect(process.env.OS_SEARCH_PINYIN_ENABLED).toBe('true');
  }, 60_000);

  it('control: without servedPlatform nothing around the stack is composed', async () => {
    process.env.OS_AUTH_SECRET = SECRET;
    const out = await buildSchemaMigrationPlugins({ basePlugins: [], cwd: project(APP) });
    expect(out.plugins.map((p: any) => p?.name)).toEqual([
      WRITE_GUARD,
      'plugin.app.com.example.os22506unit',
      'com.objectstack.platform-objects',
    ]);
  }, 60_000);

  /**
   * [#22580] The composition records, where it decides it, whether its set
   * mirrors the served boot — the fact `os migrate plan`'s unmanaged-tables
   * sweep gates on. Every shape a project can be in, each answer its own.
   */
  it('[#22580] records whether the set mirrors the served boot — per project shape, never from hostConfigLoaded', async () => {
    // A compiled artifact and NO config: `hostConfigLoaded` is false, and the
    // set IS the served boot's once the served platform is composed.
    const artifactApp = { type: 'app', name: 'plugin.app.demo' };
    const artifact = await buildSchemaMigrationPlugins({ basePlugins: [artifactApp], cwd: tempProject(), servedPlatform: {} });
    expect(artifact.hostConfigLoaded).toBe(false);
    expect(artifact.servedBoot).toEqual({ mirrored: true });

    const config = await buildSchemaMigrationPlugins({ basePlugins: [], cwd: project(APP), servedPlatform: {} });
    expect(config.servedBoot).toEqual({ mirrored: true });

    // The controls: each set that does NOT mirror the served boot, with its reason.
    const stackOnly = await buildSchemaMigrationPlugins({ basePlugins: [], cwd: project(APP) });
    expect(stackOnly.servedBoot).toEqual({ mirrored: false, reason: 'stack-only' });

    const unloadable = await buildSchemaMigrationPlugins({
      basePlugins: [], cwd: project("throw new Error('fixture: os22580 unloadable');\n"), servedPlatform: {},
    });
    expect(unloadable.hostConfigLoaded).toBe(false);
    expect(unloadable.servedBoot).toEqual({ mirrored: false, reason: 'config-unloadable' });

    const nothing = await buildSchemaMigrationPlugins({ basePlugins: [], cwd: tempProject(), servedPlatform: {} });
    expect(nothing.servedBoot).toEqual({ mirrored: false, reason: 'nothing-to-compose' });
  }, 120_000);
});

describe('composeProviderForDeclarations (#22506)', () => {
  it('runs init with a context that registers NO hook — kernel:ready included — and suppresses start', async () => {
    const registered: string[] = [];
    const calls: string[] = [];
    const provider = {
      name: 'com.example.provider',
      async init(ctx: any) {
        calls.push('init');
        ctx.hook('kernel:ready', async () => { calls.push('dispatcher armed'); });
        ctx.hook('kernel:bootstrapped', async () => { /* never */ });
        ctx.registerService('svc', {});
      },
      async start() { calls.push('start'); },
    };
    const wrapped = composeProviderForDeclarations(provider);
    const services: string[] = [];
    await wrapped.init({
      hook: (name: string) => { registered.push(name); },
      registerService: (name: string) => { services.push(name); },
    } as any);
    await wrapped.start();
    expect(calls).toEqual(['init']);
    expect(registered).toEqual([]);
    // Everything that is not a hook still reaches the kernel's context.
    expect(services).toEqual(['svc']);
    expect(wrapped.name).toBe('com.example.provider');
  });

  it('control: the host posture still registers kernel:ready', async () => {
    const registered: string[] = [];
    const host = { name: 'com.example.host', async init(ctx: any) { ctx.hook('kernel:ready', async () => {}); } };
    await composeForDeclarations(host).init({ hook: (name: string) => { registered.push(name); } } as any);
    expect(registered).toEqual(['kernel:ready']);
  });
});
