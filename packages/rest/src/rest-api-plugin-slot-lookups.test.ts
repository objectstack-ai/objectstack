// Copyright (c) 2025 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#4251 B4] The REST composition root's slot lookups, pinned at runtime.
 *
 * `rest-api-plugin.ts` resolves the service slots enumerated by `BOOT_SLOTS`
 * and `PROVIDERS` below and hands most of them to `RestServer` as
 * lazily-invoked providers. B4 replaced the `any` on every one of those
 * lookups with the slot's contract — a change that cannot alter behaviour, but
 * CAN silently mis-wire it: the providers are positional arguments of one
 * constructor, all with the same shape (`(environmentId?) => Promise<unknown>`),
 * so a provider that resolves the wrong slot name is assignable everywhere and
 * invisible to the compiler.
 *
 * ⛔ [#17716] Neither the slot count nor the argument span is written in this
 * header as a numeral, on purpose. The two that were — a spelled-out slot
 * count, and an "arguments A..B of an N-argument constructor" span — were
 * undated present-tense constants. The span figures were accurate the day B4
 * wrote them and went stale by one the day a provider was appended to the
 * constructor; the slot count matched no quantity derivable from
 * `rest-api-plugin.ts` even then. Nothing recomputes a sentence, and a reader
 * cannot tell a figure that was never measured from one that has since
 * drifted. Both figures now exist only in the tables below and in the cases
 * that pin them, so the only spelling of either is one this suite can fail on.
 *
 * Why a RUNTIME pin and not a type-level one. ⚠️ NOT because nothing compiles
 * this file. `packages/rest/tsconfig.json` does exclude its `.test.ts` files,
 * but that is the BUILD config alone: the sibling `tsconfig.test.json` puts
 * this layer back in front of tsc (`include: ["src/**\/*"]`) and the package's
 * own `typecheck` NAMES it — `tsc --noEmit && pnpm check:test-typecheck`, whose
 * second half runs `--project tsconfig.test.json`. This header used to say the
 * package "declares no `typecheck` script (it is a DEBT/TEST_DEBT ledger
 * entry), so NO tsc program compiles this file"; all three halves are false on
 * this tree — the script exists, neither the `DEBT` nor the `TEST_DEBT` object
 * literal in `scripts/check-type-check-coverage.mjs` names `@objectstack/rest`,
 * and `tsc --listFiles -p tsconfig.test.json` lists this file. A
 * `@ts-expect-error` written here is LIVE and reports TS2578 the moment it
 * suppresses nothing — not the phantom-check shape AGENTS.md bans and
 * #5286 / #5449 paid for.
 *
 * It is a runtime pin for a reason that outlives any script list: the property
 * is not expressible as a type. `RestServer` receives the providers as
 * POSITIONAL parameters declared with one identical type,
 * `(environmentId?: string) => Promise<any | undefined>`, so every permutation
 * of them is assignable and no assertion over that signature can go red when
 * the wiring is wrong. And the slot name a provider resolves is a string
 * literal handed to `PluginContext.getService<T>(name: string): T` — a bare
 * `string` parameter whose `T` the CALLER supplies, so neither the argument type
 * nor the result type carries evidence of which slot was read. "This argument
 * resolves that slot" is a value-level identity between a position and a literal
 * inside a closure body: only invoking the closure observes it, and the same
 * holds for the SET of slot names, which exists only as the `getService` calls
 * `init`/`start` actually make. So that is what this pins:
 *
 *   1. every provider resolves the slot it is NAMED for (the mapping the B4
 *      types assert, verified against the registry), and
 *   2. the exact set of slot names the boot asks for — so a retyped literal
 *      (`'sharingRules'` → `'sharing-rules'`) fails here rather than degrading
 *      one route to a permanent 501 in production.
 */

import { describe, it, expect, vi } from 'vitest';
// The real `RestServer` this file extends reaches `@objectstack/objectql` only
// through a dynamic import inside three route handlers (`meta-object-state-routes.ts`,
// `meta-record-currency-backfill-route.ts`, `meta-unit-code-backfill-route.ts`). A module-top import pays that load
// during COLLECTION, which vitest clocks against nothing, so no case's timeout
// window can ever hold it (`scripts/check-test-source-alias.mjs`, "The source
// reach"). The source keeps its dynamic import; this only decides where the
// first load is paid.
import '@objectstack/objectql';

const captured = vi.hoisted(() => ({ ctorArgs: [] as unknown[][] }));

// Capture RestServer's constructor arguments without registering ~hundreds of
// routes. Everything else in the module (RestEnvRegistry & co) stays real, so
// the plugin's imports resolve normally.
//
// The double EXTENDS the real class rather than replacing it: `registerRoutes`
// is the only expensive thing here, so it is the only thing suppressed, and
// every other method the composition root calls stays the production one. That
// matters beyond tidiness — the plugin also asks the instance for the API base
// (`getApiBasePath()`, commit fec784863), and a hand-written stub that lists only the
// methods the plugin happened to call the day it was written turns each new
// collaborator call into a `TypeError` here, in a file about slot WIRING that
// has no opinion on the base. Inheriting the contract keeps this test measuring
// its own subject. The real constructor is field assignment plus
// `new RouteManager(server)` (a `Map`), so nothing is paid for it.
vi.mock('./rest-server.js', async (importOriginal) => {
  const actual = await importOriginal<typeof import('./rest-server.js')>();
  return {
    ...actual,
    RestServer: class extends actual.RestServer {
      constructor(...args: unknown[]) {
        super(...(args as ConstructorParameters<typeof actual.RestServer>));
        captured.ctorArgs.push(args);
      }
      override registerRoutes(): void {
        /* routes are not under test here */
      }
    },
  };
});

const { createRestApiPlugin } = await import('./rest-api-plugin.js');

/**
 * The provider arguments, by their position in the `RestServer` constructor.
 * `slot` is the service name the provider must resolve — the claim each B4 type
 * annotation makes, restated in a form the runtime can check.
 */
const PROVIDERS = [
  { index: 6, label: 'authServiceProvider', slot: 'auth', scope: 'environment' },
  { index: 7, label: 'objectQLProvider', slot: 'objectql', scope: 'environment' },
  { index: 8, label: 'emailServiceProvider', slot: 'email', scope: 'environment' },
  { index: 9, label: 'sharingServiceProvider', slot: 'sharing', scope: 'environment' },
  { index: 11, label: 'approvalsServiceProvider', slot: 'approvals', scope: 'environment' },
  { index: 12, label: 'sharingRulesServiceProvider', slot: 'sharingRules', scope: 'environment' },
  { index: 13, label: 'i18nServiceProvider', slot: 'i18n', scope: 'environment' },
  { index: 14, label: 'analyticsServiceProvider', slot: 'analytics', scope: 'environment' },
  { index: 15, label: 'settingsServiceProvider', slot: 'settings', scope: 'environment' },
  { index: 17, label: 'securityServiceProvider', slot: 'security', scope: 'environment' },
  { index: 19, label: 'metadataServiceProvider', slot: 'metadata', scope: 'environment' },
  // [#17716] The appended parameter #15256's own docblock warns about. Its
  // provider is kernel-first (`ctx.getKernel()?.getServiceAsync('tenancy')`)
  // and falls back to `ctx.getService('tenancy')` for a host with no async
  // accessor — which is the host `mockCtx` builds, so driving it records
  // `tenancy` in `asked` exactly as every sibling row does. LAZINESS WAS NEVER
  // WHY IT WAS INVISIBLE: `objectQLProvider` at index 7 has the identical
  // two-leg shape and has always been covered. It was invisible because it was
  // absent from this table, so nothing ever drove it, the slot was never asked
  // for, the set the last case compares could not contain it, and the guard
  // read green against ANY binding at this position.
  { index: 20, label: 'tenancyServiceProvider', slot: 'tenancy', scope: 'host' },
  // [#30955] Appended after it, by the same rule: the ledger's writers, which
  // the export door records each export through.
  { index: 21, label: 'auditServiceProvider', slot: 'audit', scope: 'environment' },
] as const;

/**
 * [#30011] `scope: 'environment'` marks the providers that, given an
 * environment id AND a `kernel-manager`, read the slot on THAT environment's
 * kernel instead of this plugin's own — the slots whose occupants a hosted
 * environment's kernel mounts ([#30192] added `auth`, `i18n`, `settings`,
 * `security` and `metadata` to #30011's five, and [#30218] the `objectql`
 * engine). `host` rows read this plugin's
 * kernel whatever id they are handed. The hosted behaviour itself is pinned end to end in
 * `rest-environment-scoped-providers.test.ts`; this table only says which
 * kernel each provider asks, so the slot-identity cases below can ask the
 * right one.
 */
const ENVIRONMENT_SCOPED = PROVIDERS.filter((p) => p.scope === 'environment');

/**
 * The `kernel-manager` double: every environment's kernel answers one
 * distinguishable occupant per slot, and records each slot it was asked for.
 */
function envKernelManager() {
  const envAsked: Array<{ env: string; slot: string }> = [];
  const occupant = (env: string, slot: string) => ({ __env: env, __slot: slot });
  const cache = new Map<string, Record<string, unknown>>();
  const occupantOf = (env: string, slot: string) => {
    let byEnv = cache.get(env);
    if (!byEnv) { byEnv = {}; cache.set(env, byEnv); }
    return (byEnv[slot] ??= occupant(env, slot));
  };
  return {
    envAsked,
    occupantOf,
    getOrCreate: vi.fn(async (env: string) => ({
      getServiceAsync: async (slot: string) => {
        envAsked.push({ env, slot });
        return occupantOf(env, slot);
      },
    })),
  };
}

/**
 * The positional arguments inside the provider span that are deliberately NOT
 * providers — so the span is accounted for END TO END, rather than up to
 * whichever argument someone last remembered.
 *
 * [#17716] This table is why the span needs no numeral. With it, every index
 * from the first provider to the last argument the composition root passes is
 * either covered by `PROVIDERS` or excused here, and `accounts for every
 * positional argument` below fails on any that is neither. An argument
 * APPENDED to `RestServer` — the move #15256 made precisely because inserting
 * one mid-list "would silently re-bind every positional argument after it" —
 * now forces a decision here instead of landing uncovered.
 */
const NON_PROVIDERS_IN_SPAN = [
  {
    index: 10,
    label: '_retiredReportsServiceProvider',
    why: 'RETIRED slot (#20102) — the saved-report provider left with its routes; kept positional, passed `undefined`',
  },
  {
    index: 16,
    label: 'serviceExistsProvider',
    why: '`(name: string) => boolean` — a presence probe, pinned by its own case below',
  },
  {
    index: 18,
    label: 'requestEnvResolver',
    why: '`RestRequestEnvResolver` — a resolver instance, not a slot provider',
  },
  {
    index: 22,
    label: 'kernelServiceProvider',
    why: '`(name, environmentId?) => Promise<unknown>` — a BY-NAME lookup for the service an object declares as its `schemaReadDelegate` (decision 6840464379), so it names no slot of its own; pinned by its own case below',
  },
  {
    index: 23,
    label: 'environmentMembership',
    why: '`{ enforced: boolean }` — the host\'s environment-membership switch, a value resolved at boot, not a slot provider; pinned in `rest-environment-membership-door.test.ts`',
  },
  {
    index: 24,
    label: 'classifiedKernelServiceProvider',
    why: '`(name, environmentId?) => Promise<ClassifiedKernelServiceLookup>` — the same BY-NAME lookup made in the request\'s environment, with its two quiet misses told apart, for the `knowledge_source` save (ADR-0161 K4); names no slot of its own; pinned by its own case below and on real kernels in `rest-environment-scoped-providers.test.ts`',
  },
] as const;

/**
 * Every slot name the boot itself resolves, before any route runs.
 *
 * `external-datasource` is deliberately NOT here: its lookup lives inside a
 * per-request closure (`external-datasource-routes.ts`), so registering the
 * routes resolves nothing — the federation routes answer 503 per request when
 * the service is absent rather than deciding it once at boot.
 */
const BOOT_SLOTS = [
  'manifest',
  'http.server',
  'protocol',
  'kernel-manager',
  'env-registry',
  'kernel-resolver',
  // [#14503] `package` is NOT here any more: the package registrar mounts
  // `POST /packages/publish` unconditionally and resolves the `package` slot
  // per request, inside the handler (#7563) — the boot-time lookup that used
  // to decide whether to mount its three (since-removed) read/delete routes
  // is gone with them. Same shape as `external-datasource` below.
] as const;

function mockServer() {
  return {
    get: vi.fn(),
    post: vi.fn(),
    put: vi.fn(),
    delete: vi.fn(),
    patch: vi.fn(),
    use: vi.fn(),
    listen: vi.fn().mockResolvedValue(undefined),
    close: vi.fn().mockResolvedValue(undefined),
  };
}

/** One distinguishable fake per slot, so "which slot did it read" is provable. */
function allServices(): Record<string, unknown> {
  const services: Record<string, unknown> = {
    'http.server': mockServer(),
    protocol: { getDiscovery: vi.fn() },
    manifest: { register: vi.fn() },
    'kernel-manager': envKernelManager(),
    'env-registry': { resolveByHostname: vi.fn() },
    'kernel-resolver': { resolveKernel: vi.fn() },
    'default-project': { environmentId: 'env_only' },
    package: { listPackages: vi.fn() },
    'external-datasource': { validateAll: vi.fn() },
  };
  for (const { slot } of PROVIDERS) services[slot] = { __slot: slot };
  return services;
}

function mockCtx(services: Record<string, unknown>) {
  const asked: string[] = [];
  return {
    asked,
    ctx: {
      registerService: vi.fn(),
      getService: vi.fn((name: string) => {
        asked.push(name);
        if (name in services) return services[name];
        throw new Error(`Service '${name}' not found`);
      }),
      getServices: vi.fn(() => new Map(Object.entries(services))),
      hook: vi.fn(),
      trigger: vi.fn().mockResolvedValue(undefined),
      logger: { debug: vi.fn(), info: vi.fn(), warn: vi.fn(), error: vi.fn() },
      getKernel: vi.fn(),
    },
  };
}

async function boot(services: Record<string, unknown>, config?: Parameters<typeof createRestApiPlugin>[0]) {
  captured.ctorArgs.length = 0;
  const { ctx, asked } = mockCtx(services);
  const plugin = createRestApiPlugin(config);
  await plugin.init?.(ctx as never);
  await plugin.start?.(ctx as never);
  expect(captured.ctorArgs).toHaveLength(1);
  return { args: captured.ctorArgs[0]!, asked, ctx };
}

describe('[#4251 B4] rest-api-plugin slot lookups', () => {
  it('resolves each provider from the slot it is named for', async () => {
    const services = allServices();
    const { args } = await boot(services);

    const km = services['kernel-manager'] as ReturnType<typeof envKernelManager>;
    for (const { index, label, slot, scope } of PROVIDERS) {
      const provider = args[index] as (environmentId?: string) => Promise<unknown>;
      expect(typeof provider, `${label} must be wired at argument ${index}`).toBe('function');
      // The provider must hand back the instance registered in ITS slot — not
      // a sibling's. Same shape for all of them, so only identity proves it.
      // [#30011] An environment-scoped provider asked for an environment reads
      // that environment's kernel; asked for none, or for the control plane,
      // it reads this plugin's own.
      await expect(provider('env_1'), `${label} must resolve '${slot}'`).resolves.toBe(
        scope === 'environment' ? km.occupantOf('env_1', slot) : services[slot],
      );
      await expect(provider(), `${label} must resolve '${slot}' on its own kernel for no environment`).resolves.toBe(
        services[slot],
      );
      await expect(provider('platform'), `${label} must resolve '${slot}' on its own kernel for the control plane`).resolves.toBe(
        services[slot],
      );
    }
  });

  it('accounts for every positional argument from the first provider to the last', async () => {
    const services = allServices();
    const { args } = await boot(services);

    const classified = new Set<number>([
      ...PROVIDERS.map((p) => p.index),
      ...NON_PROVIDERS_IN_SPAN.map((p) => p.index),
    ]);

    // Derived from the captured call, never hand-typed. The span ends at the
    // LAST argument the composition root passes, so an argument appended to
    // `RestServer` falls inside it by construction and has to be classified.
    const firstProvider = Math.min(...PROVIDERS.map((p) => p.index));
    const span: number[] = [];
    for (let i = firstProvider; i < args.length; i++) span.push(i);

    expect(
      span.filter((i) => !classified.has(i)),
      'a positional argument in the provider span is covered by neither PROVIDERS nor NON_PROVIDERS_IN_SPAN — add a row (provider) or an entry (not a provider)',
    ).toEqual([]);
    // And no row may outlive its argument: a removed parameter takes its row
    // with it, rather than leaving one that silently asserts nothing.
    expect(
      [...classified].filter((i) => i >= args.length),
      'a row points past the end of the argument list the composition root passes',
    ).toEqual([]);
  });

  it('passes nothing in the retired saved-report slot (#20102)', async () => {
    // The slot survives only so later positional arguments keep their
    // binding. Anything but `undefined` here would be a provider for routes
    // that no longer exist — and `RestServer` types the slot `undefined`, so
    // the composition root cannot compile one in.
    const { args } = await boot(allServices());
    expect(args.length).toBeGreaterThan(10);
    expect(args[10]).toBeUndefined();
    expect(typeof args[9], 'the neighbour is still the sharing provider').toBe('function');
    expect(typeof args[11], 'the neighbour is still the approvals provider').toBe('function');
  });

  it('passes the host environment-membership switch the dispatcher plugin reads, through the one shared function', async () => {
    const scoped = { api: { api: { enableProjectScoping: true, projectResolution: 'auto' } } } as any;
    const unscoped = { api: { api: { enableProjectScoping: false } } } as any;
    const cases: Array<[string, Parameters<typeof createRestApiPlugin>[0], boolean]> = [
      ['no config: off', undefined, false],
      ['scoping on, no explicit switch: on', scoped, true],
      ['scoping on, api.enforceProjectMembership false: off', { ...scoped, enforceProjectMembership: false }, false],
      ['scoping off, no explicit switch: off', unscoped, false],
      ['scoping off, api.enforceProjectMembership true: on', { ...unscoped, enforceProjectMembership: true }, true],
    ];
    for (const [label, config, enforced] of cases) {
      const { args } = await boot(allServices(), config);
      expect(args[23], label).toEqual({ enforced });
    }
  });

  it('passes the env-registry and default-environment seams as RestServer declares them', async () => {
    const services = allServices();
    const { args } = await boot(services);

    // `envRegistry` is a plain instance, not a provider (constructor arg 4).
    expect(args[4]).toBe(services['env-registry']);
    // `defaultEnvironmentIdProvider` reads the one field this plugin declares
    // on the `default-project` slot.
    expect((args[5] as () => string | undefined)()).toBe('env_only');
  });

  it('reports service presence without touching the occupant', async () => {
    const services = allServices();
    const { args } = await boot(services);
    const exists = args[16] as (name: string) => boolean;

    expect(exists('analytics')).toBe(true);
    // An empty slot throws out of `getService`; the probe answers false rather
    // than propagating.
    expect(exists('nope-not-registered')).toBe(false);
  });

  it('looks up a declared schemaReadDelegate service by name, on the kernel of the environment asked for (decision 6840464379)', async () => {
    const services = allServices();
    const { args } = await boot(services);
    const km = services['kernel-manager'] as ReturnType<typeof envKernelManager>;
    const byName = args[22] as (name: string, environmentId?: string) => Promise<unknown>;

    expect(typeof byName, 'kernelServiceProvider must be wired at argument 22').toBe('function');
    await expect(byName('approvals', 'env_1')).resolves.toBe(km.occupantOf('env_1', 'approvals'));
    await expect(byName('approvals')).resolves.toBe(services.approvals);
    await expect(byName('approvals', 'platform')).resolves.toBe(services.approvals);
    // A name nothing registers is no service: the object stays absent, no throw.
    await expect(byName('nope-not-registered')).resolves.toBeUndefined();
  });

  it('answers the classified by-name lookup on the kernel of the environment asked for (ADR-0161 K4)', async () => {
    const services = allServices();
    const { args } = await boot(services);
    const km = services['kernel-manager'] as ReturnType<typeof envKernelManager>;
    const classified = args[24] as (name: string, environmentId?: string) => Promise<unknown>;

    expect(typeof classified, 'classifiedKernelServiceProvider must be wired at argument 24').toBe('function');
    await expect(classified('approvals', 'env_1')).resolves.toEqual({ outcome: 'resolved', value: km.occupantOf('env_1', 'approvals') });
    await expect(classified('approvals')).resolves.toEqual({ outcome: 'resolved', value: services.approvals });
    await expect(classified('approvals', 'platform')).resolves.toEqual({ outcome: 'resolved', value: services.approvals });
    await expect(classified('nope-not-registered')).resolves.toEqual({ outcome: 'never-registered' });
  });

  it('asks for exactly the slots it declares, and no others', async () => {
    const services = allServices();
    const { args, asked } = await boot(services);

    // Providers are lazy, so drive every one to make its lookup observable —
    // once for an environment and once for none, so every slot is asked of
    // the kernel each provider reads it on.
    for (const { index } of PROVIDERS) {
      await (args[index] as (environmentId?: string) => Promise<unknown>)('env_1');
      await (args[index] as (environmentId?: string) => Promise<unknown>)();
    }
    (args[5] as () => string | undefined)();

    const expected = new Set<string>([
      ...BOOT_SLOTS,
      'default-project',
      ...PROVIDERS.map((p) => p.slot),
    ]);
    expect(new Set(asked)).toEqual(expected);
    // [#30011] …and the environment's kernel was asked for exactly the
    // environment-scoped slots, each for the environment named.
    const km = services['kernel-manager'] as ReturnType<typeof envKernelManager>;
    expect(km.envAsked).toEqual(ENVIRONMENT_SCOPED.map((p) => ({ env: 'env_1', slot: p.slot })));
  });

  it('degrades without optional slots — every provider answers undefined, no throw', async () => {
    // Only the two slots `start()` hard-requires; every other lookup throws.
    const services: Record<string, unknown> = {
      'http.server': mockServer(),
      protocol: { getDiscovery: vi.fn() },
    };
    const { args } = await boot(services);

    for (const { index, label } of PROVIDERS) {
      const provider = args[index] as (environmentId?: string) => Promise<unknown>;
      await expect(provider('env_1'), `${label} must degrade to undefined`).resolves.toBeUndefined();
    }
    expect(args[4]).toBeUndefined();
    expect((args[5] as () => string | undefined)()).toBeUndefined();
    expect((args[16] as (name: string) => boolean)('analytics')).toBe(false);
    await expect((args[22] as (name: string, environmentId?: string) => Promise<unknown>)('approvals', 'env_1')).resolves.toBeUndefined();
  });
});

describe('[#30011] a single-kernel deployment reads the environment-scoped slots exactly as before', () => {
  it('with no kernel-manager, each environment-scoped provider reads its slot on the plugin\'s own kernel, whatever environment it is asked for', async () => {
    // Today's single-kernel composition: no `kernel-manager`, no resolver.
    // Before the fix every one of the five read `ctx.getService(slot)`
    // unconditionally; with no manager to hand out an environment's kernel
    // that is still the only answer, for every id a route can pass.
    const services = allServices();
    delete services['kernel-manager'];
    delete services['kernel-resolver'];
    delete services['env-registry'];
    const { args, ctx } = await boot(services);

    // [#30192] `auth`, `i18n`, `settings`, `security` and `metadata` joined
    // the five #30011 scoped, [#30218] `objectql`, and [#30955] `audit`;
    // `tenancy` stays on the host.
    expect(ENVIRONMENT_SCOPED.map((p) => p.slot)).toEqual([
      'auth', 'objectql', 'email', 'sharing', 'approvals', 'sharingRules', 'i18n', 'analytics', 'settings', 'security', 'metadata',
      'audit',
    ]);
    for (const { index, label, slot } of ENVIRONMENT_SCOPED) {
      const provider = args[index] as (environmentId?: string) => Promise<unknown>;
      for (const environmentId of ['env_1', undefined, 'platform']) {
        ctx.getService.mockClear();
        await expect(provider(environmentId), `${label}(${String(environmentId)})`).resolves.toBe(services[slot]);
        // One lookup, of this slot, on this plugin's context.
        expect(ctx.getService.mock.calls).toEqual([[slot]]);
      }
    }
  });
});
