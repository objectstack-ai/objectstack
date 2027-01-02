// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import path from 'node:path';
import fs from 'node:fs';
import {
  isDevelopmentBoot,
  isFederatedObject,
  readDeploymentOrgScopingEntitlement,
  resolveAuthSecret,
  resolvePlatformAuthComposition,
  resolveStackTiers,
  stackSuppliesAuthPlugin,
  type PlatformAuthSkipReason,
} from '@objectstack/core';
import { stampSearchPinyinEnabled } from '@objectstack/types';
import { isDeclaredByHost } from '@objectstack/types/node';
import { describeAiAutoInjectRefusal, mountsAiServicePlugin, resolveAiServiceLoad } from './ai-service-auto-inject.js';
import { isAppPluginLike } from './graft-runtime-hooks.js';
import {
  createInstalledPackagesProbe,
  installLocalDoorFor,
  sharedPackageStateFor,
  unavailableDatasource,
  uncomposedInstalledPackagesReading,
  type InstalledAppsAlone,
  type InstalledPackagesProbe,
} from './installed-packages-reading.js';
import { readSavedChanges } from './saved-changes-reading.js';
import {
  describeInstalledPluginLeftOut,
  describeRefusedInstalledPlugin,
  installedPluginsBeside,
  readInstallationRecords,
  type InstalledPluginsReading,
} from './installed-plugins-reading.js';
import { mergeBootConfig } from './merge-boot-config.js';
import { isHostConfig } from './plugin-detection.js';
import { readInstalledAppNeeds } from './installed-app-capabilities.js';
import {
  initWithoutSignIn,
  meetSignInDependency,
  requiredServicesWithoutSignIn,
  signInAwareGetService,
  type SignInOnThisBoot,
} from './sign-in-dependency.js';
import {
  resolveStackCollection,
  stackBootPlugins,
  stackDeclaredCapabilities,
  stackDeclaresMetadata,
} from './stack-collections.js';

/**
 * The object set a SCHEMA migration is planned against (#12938).
 *
 * ## What was wrong
 *
 * `os migrate plan` / `os migrate apply` boot through `createStandaloneStack`,
 * whose plugin list is the data stack (`DefaultDatasourcePlugin`,
 * `MetadataPlugin`, `ObjectQLPlugin`) plus `AppPlugin` when a compiled artifact
 * is found — and, in that file's own words, it "never loads
 * `objectstack.config.ts`". No platform plugin was composed either: the sibling
 * DATA subcommands reach `PlatformObjectsPlugin` through
 * {@link ./data-migration-plugins.js}, and `plan`/`apply` passed no
 * `extraPlugins` at all.
 *
 * `detectManagedDrift()` iterates the driver's `managedObjectFields`, which only
 * ever holds what got REGISTERED. So on a real deployment the pair diffed a
 * five-table subset — `sys_metadata`, `sys_metadata_audit`,
 * `sys_metadata_commit`, `sys_metadata_history`, `sys_view_definition` — and
 * reported `0` drift over it. That failure is silent in the direction that reads
 * as success: with nothing registered there is no drift, so the command printed
 * "Physical schema is in sync with metadata — nothing to migrate."
 *
 * And the driver's OWN drift message prescribes this command. The
 * `replace_unique_index` warning `reconcileAndWarnDrift` emits at boot — with
 * the FULL registered object set, so it names tables like `sys_position`
 * correctly — ends `run "os migrate apply"`. Measured on a control plane
 * carrying ~80 `sys_*` tables: the boot detector reported ten findings while
 * `os migrate plan` against the same database examined five tables and answered
 * "in sync".
 *
 * ## What this composes, and why exactly this
 *
 * The set is derived from `serve`'s own assembly rather than hand-picked:
 *
 *  - **The host config's plugins**, when an `objectstack.config.{ts,js,mjs}` is
 *    present — this is `serve`'s `plugins = config.plugins` step, each entry by
 *    `serve`'s rule for one (`materializeStackPlugin`, `@objectstack/core`;
 *    #22506, {@link materializeHostPlugins}). On a deployment whose whole object
 *    set comes from its config (ObjectOS Cloud's control plane is the
 *    measured one: `createCloudStack()` returns the plugins, and the app has no
 *    compiled artifact at all) this is the ONLY half that matters.
 *  - **`AppPlugin(config)`**, when the config carries top-level metadata and
 *    brings no `AppPlugin` of its own — `serve` step 3, same presence test
 *    ({@link isAppPluginLike}), so top-level `objects`/`flows` reach the
 *    registry here exactly as they do there. The config's pinyin-search
 *    decision is stamped as `serve` stamps it (#22506), so the `__search`
 *    companion columns its boot provisions are in the schema view too.
 *  - **`PlatformObjectsPlugin`**, when absent — `serve` step 5c, composed on
 *    every served boot.
 *  - **What `os serve` mounts AROUND the stack — where the caller asks: `os
 *    migrate plan` and `apply`, `os audit verify` and others** (`servedPlatform`, #22506, {@link composeServedPlatform}): the auth
 *    family behind `serve`'s auth gate, the provider of every capability its
 *    resolver mounts (the stack's `requires` and the always-on slate), and the
 *    REST API plugin — each through the rule `serve` reads, each for its
 *    declarations only ({@link composeProviderForDeclarations}). Without it an
 *    app declaring `requires: ['auth']` planned 9 of the 68 tables its boot
 *    created, `sys_account` among the missing, so the retired
 *    `sys_account.issuer` column was never a drop and the upgrade step that
 *    prescribes one looped. [#40004] Also the install-local door `serve`'s
 *    marketplace wiring mounts on both of its arms (`sys_unmanaged_copy`).
 *  - **Otherwise, a `requires`-supplied provider a composed plugin hard-depends
 *    on** (#21732) — `serve` step 5's token lookup, narrowed to the providers the
 *    kernel cannot order the composition without, each in a measured inert
 *    posture ({@link resolveRequiredProviders}). Without it every config that
 *    lists a connector in `plugins` and `automation` in `requires` — the blank
 *    template and the showcase among them — could not boot this command. This
 *    is the path of the one caller that does not ask for `servedPlatform`.
 *  - **The security plugin behind `serve`'s auth gate — only when the caller
 *    asks** (`authGatedSecurity`, #22371). `os migrate
 *    security-catalog-overlays` needs the permission-set names the deployment's
 *    boot holds, and the security plugin declares its shipped sets only where
 *    `serve`'s auth gate composes it. The gate is the one rule `serve` asks
 *    (`resolvePlatformAuthComposition`, `@objectstack/core`), so this is not an
 *    invented object set: it is the one this deployment's boot has. That
 *    command also boots NON-deferred under `--apply`, which is why it does not
 *    ask for the whole served platform: schema sync would create its tables.
 *
 * ## Phase 1 only for host plugins — and why that is the contract, not a dodge
 *
 * `os migrate plan` is a declared dry run: the boot defers schema DDL,
 * suppresses the artifact seed and (since #9380) passes
 * `runPlatformMigrations: false` for exactly this reason — "a repair that fires
 * under them destroys the very evidence they were run to collect".
 *
 * Host plugins are arbitrary code, and the shipped ones write. Measured
 * 2026-08-28, `SecurityPlugin` composed into a deferred `plan` boot: **14
 * `Insert operation failed` records against `sys_permission_set`** — its
 * built-in permission-set / position bootstrap firing from `start()` and its
 * `kernel:ready` hooks. On a database whose tables already exist those inserts
 * do not fail, they SUCCEED: a command documented as writing nothing would seed
 * rows into the operator's production control plane.
 *
 * What a schema command needs from a plugin is its DECLARATIONS, and the kernel
 * contract puts those in `init()` — "register services, schemas, routes" —
 * while `start()` is "begin work that needs every service up" (AGENTS.md →
 * Patterns → Plugin). `SecurityPlugin` is the reference: `init()` hands
 * `securityObjects` to the `manifest` service; every seeding path is registered
 * inside `start()`. So a host plugin is composed for Phase 1 and its Phase 2 is
 * SUPPRESSED ({@link composeForDeclarations}). Same measurement with the
 * suppression in place: the same 16 managed tables, and **0** insert attempts.
 *
 * ## …and why suppressing `start()` was never the whole guarantee (#13332)
 *
 * That suppression was scoped to the shape of the ONE plugin that had been
 * measured. `composeForDeclarations` overrides `start` and nothing else, while
 * `packages/core/src/kernel.ts` fires `kernel:ready` (Phase 3),
 * `kernel:bootstrapped` (Phase 3.5) and `kernel:listening` (Phase 4)
 * unconditionally after the suppressed start pass. A writing hook REGISTERED
 * from `init()` survives on all three — so "a plan writes nothing" was a
 * property of plugins that happen to seed from `start()`, an unwritten
 * convention nothing checked. Measured downstream: a control plane whose
 * plugin created and updated `sys_ai_model` rows from an `init()`-registered
 * `kernel:ready` hook, on the `apply=false` run that is its mandatory human
 * review gate before a production schema apply.
 *
 * The fix refuses the WRITE rather than the hook
 * ({@link createDeclarationBootWriteGuard}): for the length of the kernel
 * bootstrap, the row-write members of the data-driver contract are refused on
 * every `driver.*` instance the kernel publishes. Phase-agnostic by
 * construction — a fourth phase is covered on the day it ships. Neutralising
 * `init()`-registered hooks INSTEAD would have been insufficient (a write
 * arriving by any other path still lands), and the guard stays the write
 * guarantee on every phase.
 *
 * ## …and why the post-declaration phases do not fire for host code (#21054)
 *
 * The guard refuses writes and lets the hooks run, so it cannot stop a hook's
 * READS — and on a plan a read is not harmless. A host hook that reads a table
 * the plan's composition never declares fails on every plan and prints a
 * `DATABASE_ERROR` for it: `examples/app-crm`'s `onEnable` hooks
 * `kernel:bootstrapped` and reads `sys_position` / `sys_permission_set`, six
 * such lines on every plan of a fully migrated database. A declaration boot
 * reads DECLARATIONS, so host code does not run where the kernel contract
 * says declaring is over: a host plugin's `init()` gets a context that does
 * not register `kernel:bootstrapped` / `kernel:listening` hooks, and the
 * config's `onEnable` is not executed ({@link DeclarationBootLifecycle} — the
 * two doors, why each holds for every app, and what the plan says about it).
 * `kernel:ready` host hooks still run: the contract leaves late registration
 * there, and a host that provisions its tables from one is a measured shape
 * the plan must see. This repo's own plugins are not host code; their hooks on
 * every phase are untouched.
 *
 * ⚠️ **The residue, stated rather than hidden:** a host plugin that registers
 * its objects in `start()` instead of `init()` is invisible to this
 * composition — its tables stay out of the plan. That is the same class of
 * defect one notch narrower, and it is a real one; it is accepted here because
 * the alternative measured worse (a dry run that writes). The composition says
 * out loud what it did, so a missing table is diagnosable instead of being
 * indistinguishable from "in sync".
 *
 * ⚠️ **The write guard's own residue, likewise stated** — each boundary named
 * here so a future reader can tell a deliberate one from an oversight:
 *
 *  - **`execute()` — the contract's own raw-execution escape hatch.** A
 *    REQUIRED member of `IDataDriver` (`packages/spec/src/contracts/`
 *    `data-driver.ts`, under "Raw Execution (Escape Hatch)") — on every
 *    driver, not a driver-sql extension. It is NOT refused, because a raw
 *    command is opaque to this guard: the contract admits "SQL string, shell
 *    command, or API payload", and classifying SQL text as read-vs-write is
 *    unreliable in both directions (a `SELECT` can quote the word `INSERT` in
 *    a literal; a CTE can write) — while the framework's own boot-legitimate
 *    work runs through this very seam (`metadata-protocol`'s
 *    `ensureOverlayIndex` issues its index DDL here). So a boot-window
 *    `execute()` is FORWARDED and REPORTED instead: one stderr warning per
 *    driver, a line in the composition notes, and the notes stop claiming
 *    "a plan writes nothing" for that run. `getKnex()` (a driver-sql
 *    extension, genuinely off-contract) is not intercepted; it was not the
 *    path any measured instance of this defect took.
 *  - **DDL — and its members split.** `deferSchemaDdl` holds back the
 *    `initObjects`/`syncSchema` path, which `os migrate apply` FLUSHES on
 *    purpose once the operator confirms. `dropTable` (a REQUIRED member of
 *    `IDataDriver`) and driver-sql's `rotateShards` are NOT held back by that
 *    deferral: they run `assertSchemaMutable` — a schemaMode/dialect gate,
 *    not a deferral check — and then execute immediately. They are NOT
 *    refused here either (#14126): refusing DDL an operator's own hook asked
 *    for is a behaviour change beyond what this guard exists for. So a
 *    boot-window call gets exactly the treatment `execute()` gets — FORWARDED
 *    (it executes, today as before), counted per driver/method/object, warned
 *    once per driver on stderr, named in the composition notes, and the notes
 *    withhold "a plan writes nothing" for that run
 *    ({@link DRIVER_IMMEDIATE_DDL_METHODS}). The execution itself stays an
 *    open boundary; what closed is its silence.
 *  - **Engine-held drivers — armed as they are registered (#14126).** The
 *    guard's scan covers the `driver.*` services the kernel publishes, and
 *    the only such registration repo-wide is the DEFAULT datasource's
 *    (`packages/runtime/src/default-datasource-plugin.ts`). Every OTHER
 *    datasource's driver goes straight to `engine.registerDriver` —
 *    `DatasourceConnectionService.connect()`, `AppPlugin`'s
 *    `drivers.register`, `ObjectQL.create` — never through `driver.*`, and
 *    the engine's driver map is private with no public enumerator. So the
 *    guard shadows `registerDriver` on the engine INSTANCE the kernel
 *    publishes (`objectql` / `data`, one object under two names) for the
 *    length of the boot: each driver instance is armed in place as it is
 *    registered, and the SAME instance is forwarded to the engine's own
 *    method — never a wrapper, never a second registration (the engine keeps
 *    the first instance under a held name and discards the second; identity
 *    decides). Drivers the engine ALREADY holds when the guard arms are
 *    reached through its public accessors: the default via
 *    `getDefaultDriverName()` / `getDriverByName()`, and every driver a
 *    registered object resolves to via `getDriverForObject()`. Measured on
 *    this CLI's boot: that set is exactly the default, which the `driver.*`
 *    scan armed first (`DefaultDatasourcePlugin.init()` registers it through
 *    the engine and republishes it as `driver.<name>` before this guard's
 *    `init()` is ordered), so the default keeps its `driver.*` label. What
 *    remains open, stated: an engine the kernel never publishes as a service,
 *    and a non-default driver registered BEFORE the guard armed that no
 *    registered object resolves to at either scan — neither is reachable
 *    from here without an engine change, and neither occurs in this repo's
 *    boot.
 *  - writes a plugin makes outside the database entirely (filesystem,
 *    network).
 *  - work a hook defers past the end of the bootstrap; the guard covers the
 *    boot window.
 *  - (#21054, the post-declaration phases) a host that registers a hook
 *    without the context its `init()` was handed — through `getKernel()`,
 *    or from a service factory, which the kernel calls with its own context —
 *    is outside {@link composeForDeclarations}' reach; its writes still meet
 *    the guard.
 *
 * `PlatformObjectsPlugin` is deliberately NOT suppressed: it is platform
 * infrastructure this CLI already boots fully under the sibling DATA
 * subcommands ({@link ./data-migration-plugins.js}), which are dry-run-by-default
 * too. The line is between plugins this repo owns and has measured, and host
 * code it cannot know.
 */

/**
 * The config spellings `resolveConfigPath()` auto-detects, in its order.
 *
 * Deliberately not `resolveConfigPath()` itself: that helper `process.exit(1)`s
 * when no config is found, which is right for `os build` and wrong here — a
 * project with no config is a legitimate `os migrate` target and must keep
 * behaving exactly as it does today.
 */
const HOST_CONFIG_CANDIDATES = [
  'objectstack.config.ts',
  'objectstack.config.js',
  'objectstack.config.mjs',
] as const;

/** The host config this boot would compose, or `null` when there is none. */
export function findHostConfig(cwd: string = process.cwd()): string | null {
  for (const candidate of HOST_CONFIG_CANDIDATES) {
    const abs = path.resolve(cwd, candidate);
    if (fs.existsSync(abs)) return abs;
  }
  return null;
}

/** The `start()` a declaration-phase composition substitutes. */
async function suppressedStart(): Promise<void> {
  /* Phase 2 is not run for host plugins — see this module's header. */
}

/**
 * The kernel boot phases whose CONTRACT is post-declaration work (#21054), and
 * which a declaration boot therefore does not fire for host code.
 *
 * Read off `IPluginLifecycleEvents` (`packages/spec/src/contracts/`
 * `plugin-lifecycle-events.ts`), not off a survey of what hosts do there:
 *
 *  - `kernel:bootstrapped` is the "all synchronous bootstrap has settled"
 *    anchor, for "reconcile/backfill work that consumes" the data a
 *    `kernel:ready` handler produced — reads and writes of rows, never a
 *    declaration;
 *  - `kernel:listening` is for work that must happen "strictly after every
 *    other plugin has had a chance to register routes / services /
 *    middleware during `kernel:ready`" — most notably HTTP `listen()`.
 *
 * Both say in their own words that registration is OVER by the time they
 * fire. `kernel:ready` is deliberately NOT here: the same contract puts late
 * registration in it, and a host that provisions its declared objects from a
 * `kernel:ready` hook is a measured shape (#13028) whose tables the plan has
 * to see. Writes on `kernel:ready` stay refused by the write guard.
 *
 * `kernel:shutdown` is not here either: it is the teardown of what `init()`
 * opened, the symmetric half `composeForDeclarations` forwards `destroy()` for.
 */
const POST_DECLARATION_PHASES = ['kernel:bootstrapped', 'kernel:listening'] as const;

/** One host hook a declaration boot did not register, as the plan reports it. */
export interface WithheldHostHook {
  /** The host plugin whose `init()` asked for it. */
  plugin: string;
  /** The post-declaration phase it asked for ({@link POST_DECLARATION_PHASES}). */
  phase: string;
  /** How many registrations this plugin/phase pair asked for. */
  count: number;
}

/**
 * What a declaration boot held back from HOST CODE (#21054) — the record the
 * plan's notes are written from.
 *
 * The write guard ({@link createDeclarationBootWriteGuard}) refuses a host's
 * WRITES and still lets its hooks run, which is all a write can be refused
 * with. A READ cannot be refused that way, and on a plan it is not harmless:
 * a hook that reads a table the plan's composition never declares fails on
 * every plan and prints a `DATABASE_ERROR` for it (measured on
 * `examples/app-crm`, whose `onEnable` hooks `kernel:bootstrapped` and reads
 * `sys_position` / `sys_permission_set`: six such lines per plan, on a fully
 * migrated database). So host code reaches a declaration boot through exactly
 * two doors, and each is closed at the door, for every app:
 *
 *  - a host plugin from `config.plugins` — {@link composeForDeclarations}
 *    hands its `init()` a context whose `hook()` does not register the
 *    {@link POST_DECLARATION_PHASES}, beside the `start()` it already
 *    suppressed;
 *  - the config module's own `onEnable` — run by the `AppPlugin` this
 *    composition constructs, which is told `skipOnEnable` and withholds it.
 *    (A compiled artifact cannot carry an `onEnable` at all: it is JSON, and
 *    its runtime module contributes `functions` only.)
 *
 * The platform's own hooks — this repo's plugins the CLI composes — are not
 * host code and are untouched: the plan still prints, for instance, the
 * ADR-0104 value-shape gate announcement a `kernel:bootstrapped` hook of the
 * engine makes.
 */
export interface DeclarationBootLifecycle {
  /** Every host hook not registered so far, per plugin and phase. */
  readonly withheldHooks: readonly WithheldHostHook[];
  /** The `AppPlugin` names whose `onEnable` was withheld, once the boot has started them. */
  readonly withheldOnEnable: readonly string[];
  /** Whether this boot runs sign-in, and what a host plugin that needs it meets (`./sign-in-dependency.ts`). */
  readonly signIn: SignInOnThisBoot;
  /** Record an `AppPlugin` this composition constructed with `skipOnEnable`. */
  trackApp(plugin: unknown): void;
  /** @internal what {@link composeForDeclarations} calls on a withheld registration. */
  recordWithheldHook(plugin: string, phase: string): void;
  /**
   * The line for {@link SchemaMigrationComposition.notes} — or `null` when
   * nothing was withheld, so a host with no such hook and no `onEnable` renders
   * exactly as it did before this existed. Read after the kernel bootstrap.
   */
  describe(): string | null;
}

/** Build the record. See {@link DeclarationBootLifecycle}. */
export function createDeclarationBootLifecycle(): DeclarationBootLifecycle {
  const hooks = new Map<string, WithheldHostHook>();
  const apps: Array<{ name?: unknown; onEnableWithheld?: unknown }> = [];
  const withheldOnEnable = (): string[] => apps
    .filter((app) => app.onEnableWithheld === true)
    .map((app) => (typeof app.name === 'string' ? app.name : '(unnamed app)'));

  return {
    get withheldHooks(): readonly WithheldHostHook[] { return [...hooks.values()]; },
    get withheldOnEnable(): readonly string[] { return withheldOnEnable(); },
    signIn: { runs: true, leaveOut: null },
    trackApp(plugin: unknown): void {
      if (plugin && typeof plugin === 'object') apps.push(plugin as (typeof apps)[number]);
    },
    recordWithheldHook(plugin: string, phase: string): void {
      const key = `${plugin}|${phase}`;
      const seen = hooks.get(key);
      if (seen) seen.count += 1;
      else hooks.set(key, { plugin, phase, count: 1 });
    },
    describe(): string | null {
      const parts: string[] = [];
      const onEnable = withheldOnEnable();
      if (onEnable.length > 0) {
        parts.push(`did not execute runtime.onEnable of ${onEnable.join(', ')}`);
      }
      if (hooks.size > 0) {
        const total = [...hooks.values()].reduce((n, h) => n + h.count, 0);
        const detail = [...hooks.values()]
          .map((h) => `${h.plugin} on ${h.phase}${h.count > 1 ? ` x${h.count}` : ''}`)
          .join(', ');
        parts.push(`did not register ${total} host hook(s) on post-declaration phases (${detail})`);
      }
      if (parts.length === 0) return null;
      return (
        `This declaration boot ${parts.join(', and ')}: it composes host code for what it `
        + 'DECLARES, and reconcile/backfill or listener work belongs to a served boot of the same '
        + 'stack — so none of it ran here, and none of it affects the plan below.'
      );
    },
  };
}

/**
 * The context a host plugin's `init()` receives on a declaration boot: the
 * kernel's own, with `hook()` declining the {@link POST_DECLARATION_PHASES}.
 *
 * A Proxy for the reason {@link composeForDeclarations} is one — every other
 * member forwarded, exactly one overridden. A hook the host registers on any
 * other name (`kernel:ready`, `kernel:shutdown`, a data hook, its own event)
 * is registered as before.
 */
function declarationContext(
  ctx: unknown,
  owner: string,
  lifecycle: DeclarationBootLifecycle | undefined,
  withheld: 'post-declaration' | 'every-hook' = 'post-declaration',
): unknown {
  if (!ctx || typeof ctx !== 'object') return ctx;
  const target = ctx as Record<string | symbol, unknown>;
  const hook = (name: unknown, ...rest: unknown[]): unknown => {
    // [#22506] A platform provider registers no hook at all — see
    // {@link composeProviderForDeclarations}. Nothing is recorded: the record
    // is about HOST code, and this is the platform's own.
    if (withheld === 'every-hook') return undefined;
    if ((POST_DECLARATION_PHASES as readonly unknown[]).includes(name)) {
      lifecycle?.recordWithheldHook(owner, String(name));
      return undefined;
    }
    return Reflect.apply(target.hook as (...a: unknown[]) => unknown, target, [name, ...rest]);
  };
  return new Proxy(target, {
    get(t, prop) {
      if (prop === 'hook' && typeof t.hook === 'function') return hook;
      if (prop === 'getService' && lifecycle?.signIn.runs === false) return signInAwareGetService(t, owner);
      const value = t[prop];
      return typeof value === 'function' ? (value as (...a: unknown[]) => unknown).bind(t) : value;
    },
  });
}

/**
 * A host plugin composed for its DECLARATIONS: `init()` runs, `start()` does
 * not, and the hooks `init()` registers on the post-declaration phases are
 * not registered at all (#21054, {@link POST_DECLARATION_PHASES}).
 *
 * A Proxy rather than a hand-copied field list on purpose. The kernel reads
 * several identity/ordering members off a plugin instance — `name`, `version`,
 * `type`, `dependencies`, `optionalDependencies`, `requiresServices`,
 * `providesServices`, and `constructor.name` at more than one presence test —
 * and a copy that misses one does not fail, it silently mis-orders the boot or
 * defeats a de-dup check. Forwarding everything and overriding exactly the two
 * lifecycle members is the only shape in which that cannot happen: `start` is
 * replaced, `init` is forwarded with {@link declarationContext} in place of the
 * kernel's context. A host that keeps that context — to register a hook later,
 * from a `kernel:ready` handler say — keeps the declaration context with it.
 *
 * @param lifecycle where a withheld registration is recorded so the plan can
 *   name it; omitted, the registration is withheld all the same.
 *
 * Two details the trap gets right deliberately:
 *
 *  - methods are bound to the TARGET, so a plugin using real `#private` fields
 *    keeps working (a Proxy receiver would throw on those);
 *  - `constructor` is returned UNBOUND, because `fn.bind(x).name` is
 *    `'bound X'` — binding it would break every `p?.constructor?.name === 'X'`
 *    presence test, including the two this module performs.
 *
 * `destroy()` is forwarded: it is the symmetric teardown of `init()`, and a
 * plugin that connected something during Phase 1 must still be able to close it.
 *
 * ⚠️ **This suppression is not, on its own, the "writes nothing" guarantee**
 * (#13332). `init()` runs, and a hook it registers on `kernel:ready` — the
 * phase the contract leaves open for late registration — still fires after the
 * suppressed start pass. What makes the sentence true is
 * {@link createDeclarationBootWriteGuard}, which refuses the write itself; this
 * Proxy keeps Phase 2 and the post-declaration phases out of a dry run, which
 * is a different and narrower job.
 */
export function composeForDeclarations<T extends object>(
  plugin: T,
  lifecycle?: DeclarationBootLifecycle,
): T {
  return declarationProxy(plugin, lifecycle, 'post-declaration');
}

/**
 * [#22506] A PLATFORM PROVIDER composed for its declarations: `init()` runs,
 * `start()` does not, and `init()` registers NO lifecycle hook at all —
 * `kernel:ready` included, unlike {@link composeForDeclarations}.
 *
 * ## Why stricter than a host plugin
 *
 * {@link composeForDeclarations} keeps `kernel:ready` for host code on
 * purpose: a host that provisions its tables from a `kernel:ready` hook is a
 * measured shape the plan must see (#13028). A platform provider is not host
 * code, and its `kernel:ready` hooks are where its RUNTIME arms — measured on
 * #22506, `MessagingServicePlugin.init()` registers the `kernel:ready` hooks
 * that start its notification and outbound-HTTP dispatchers. Composed with the
 * host posture, both dispatchers ticked inside `os migrate plan`; the write
 * guard comes off when the bootstrap ends, so on a database holding pending
 * deliveries a dry run could have SENT them. What a schema command needs from a
 * provider is the objects its `init()` declares; its loops, schedulers,
 * dispatchers and seeding belong to a served boot.
 *
 * Whether every provider declares its objects in `init()` is not assumed: the
 * parity pin (`commands/migrate/plan.boot-parity.integration.test.ts`) compares the
 * object set a plan examines with the one a real `os serve` boot registers, per
 * example app shape, so a provider that declares from a hook fails one test.
 */
export function composeProviderForDeclarations<T extends object>(plugin: T): T {
  return declarationProxy(plugin, undefined, 'every-hook');
}

/** The Proxy both declaration postures share — see {@link composeForDeclarations}. */
function declarationProxy<T extends object>(
  plugin: T,
  lifecycle: DeclarationBootLifecycle | undefined,
  withheld: 'post-declaration' | 'every-hook',
): T {
  return new Proxy(plugin, {
    get(target, prop) {
      if (prop === 'start') return suppressedStart;
      // Read through the target so getters see the right `this`.
      const value = (target as Record<string | symbol, unknown>)[prop];
      if (prop === 'requiresServices' && lifecycle?.signIn.runs === false) return requiredServicesWithoutSignIn(value);
      if (prop === 'init' && typeof value === 'function') {
        const owner = (target as { name?: unknown }).name;
        const label = typeof owner === 'string' && owner.length > 0 ? owner : '(unnamed plugin)';
        return (ctx: unknown, ...rest: unknown[]): unknown => {
          const init = (): unknown => Reflect.apply(
            value as (...args: unknown[]) => unknown,
            target,
            [declarationContext(ctx, label, lifecycle, withheld), ...rest],
          );
          return lifecycle?.signIn.runs === false && ctx !== null && typeof ctx === 'object'
            ? initWithoutSignIn(target, label, lifecycle.signIn, ctx, init)
            : init();
        };
      }
      if (typeof value === 'function' && prop !== 'constructor') {
        return (value as (...args: unknown[]) => unknown).bind(target);
      }
      return value;
    },
  }) as T;
}

/**
 * The row-write surface of the data-driver contract
 * ({@link @objectstack/spec/contracts.IDataDriver}, declared in
 * `packages/spec/src/contracts/data-driver.ts`) — what
 * {@link createDeclarationBootWriteGuard} refuses.
 *
 * Derived from the CONTRACT rather than from a survey of which plugins write
 * today, and that is the point of the choice. A list of lifecycle phase names
 * goes stale silently — this card started as "`kernel:ready` fires after the
 * suppressed start pass" and was three phases before a line was written
 * (`kernel:ready`, `kernel:bootstrapped`, `kernel:listening`), and a fourth
 * would re-open the hole with nothing turning red. A list of contract members
 * goes stale LOUDLY: adding a write to `IDataDriver` is a spec diff, and
 * every driver in the repo has to implement it.
 *
 * Three groups of members that can write are deliberately NOT in this list,
 * and each is stated in the module header's residue census rather than
 * silently excluded: `execute()` — the contract's raw-execution escape hatch,
 * forwarded and REPORTED ({@link DRIVER_RAW_EXECUTION_METHODS}) because a raw
 * command cannot be classified as read-vs-write reliably; the IMMEDIATE DDL
 * members `dropTable`/`rotateShards`, forwarded and REPORTED the same way
 * ({@link DRIVER_IMMEDIATE_DDL_METHODS}) because refusing DDL a hook asked for
 * is not this guard's call to make; and the DEFERRED DDL path
 * `initObjects`/`syncSchema`, which `deferSchemaDdl` holds back and
 * `os migrate apply` FLUSHES once the operator confirms — guarding it here
 * would refuse the one write these commands exist to make.
 */
const DRIVER_ROW_WRITE_METHODS = [
  'create',
  'update',
  'upsert',
  'delete',
  'bulkCreate',
  'bulkUpdate',
  'bulkDelete',
  'updateMany',
  'deleteMany',
] as const;

/**
 * The contract's raw-execution escape hatch — `IDataDriver.execute()`, a
 * REQUIRED member on every driver (`packages/spec/src/contracts/`
 * `data-driver.ts`, "Raw Execution (Escape Hatch)").
 *
 * FORWARDED and REPORTED during the boot window, never refused, and the
 * reason is stated because it was weighed (#14053 review, R1): the command is
 * `unknown` by contract — "SQL string, shell command, or API payload" — and
 * classifying SQL text as read-vs-write is unreliable in both directions (a
 * `SELECT` can quote the word `INSERT` inside a literal; a CTE can write), so
 * a refusal would either break boot-legitimate reads and the framework's own
 * index DDL (`ensureOverlayIndex` runs through this seam) or rest on a guess.
 * What must never happen instead is the SILENT half: an `execute()` that
 * landed a write while the run printed an unqualified "a plan writes
 * nothing". So every boot-window call is counted per driver, warned once per
 * driver on stderr, and named in the composition notes — which drop the
 * "writes nothing" claim for that run ({@link DeclarationBootWriteGuard}).
 */
const DRIVER_RAW_EXECUTION_METHODS = ['execute'] as const;

/**
 * The DDL members that execute IMMEDIATELY during a declaration boot —
 * `IDataDriver.dropTable()` (a REQUIRED contract member: "Drop the underlying
 * table or collection (destructive)") and driver-sql's `rotateShards()`
 * (`packages/drivers/driver-sql/src/sql-driver.ts`, the lifecycle rotation
 * extension `LifecycleService` calls; it DROPs expired shards). Neither is
 * held back by `deferSchemaDdl`: both run `assertSchemaMutable` — a
 * schemaMode/dialect gate, not a deferral check — and then issue their DDL.
 *
 * FORWARDED and REPORTED, never refused, for a reason weighed on #14126:
 * refusing DDL an operator's own hook asked for is a behaviour change beyond
 * what this guard exists for (keeping a dry run from writing rows behind the
 * operator's back, and saying so), and a served boot of the same stack is
 * entitled to drop a table it declared. What must never happen is the SILENT
 * half — a `DROP TABLE` landing while the run prints an unqualified "a plan
 * writes nothing". So a boot-window call is counted per driver/method/object
 * (unlike a raw command, a DDL call names its object, and an object name is
 * already what the refusal notes echo), warned once per driver on stderr,
 * named in the composition notes, and the notes withhold the claim for that
 * run — the treatment `execute()` gets, decided ONCE for every path the guard
 * forwards rather than refuses ({@link DeclarationBootWriteGuard}).
 */
const DRIVER_IMMEDIATE_DDL_METHODS = ['dropTable', 'rotateShards'] as const;

/**
 * The kernel services under which `ObjectQLPlugin.init()` publishes the
 * engine (`packages/objectql/src/plugin.ts` — `providesServices` names both,
 * and both point at the same `ObjectQL` instance). The guard shadows
 * `registerDriver` on whichever of these it finds, keyed by instance so one
 * engine under two names is shadowed once.
 */
const ENGINE_SERVICES = ['objectql', 'data'] as const;

/** One refused write, as the plan reports it. */
export interface RefusedDeclarationWrite {
  /**
   * The `driver.*` kernel service the call was made on — or `engine.<name>`
   * for a driver the guard reached through the engine instead: registered via
   * `engine.registerDriver` during the boot, or already held by the engine
   * when the guard armed (#14126). One label per instance, decided by which
   * path reached it first; the `driver.*` scan runs first, so the default
   * keeps the label it always had.
   */
  driver: string;
  /** The contract method the caller reached for. */
  method: string;
  /** The object named in the call, or `(unknown)` when the call carried none. */
  object: string;
  /** How many times this exact driver/method/object triple was refused. */
  count: number;
}

/**
 * One driver's boot-window `execute()` traffic, as the plan reports it.
 * Forwarded, not refused — see {@link DRIVER_RAW_EXECUTION_METHODS} for why —
 * and counted per driver rather than per statement: the command is `unknown`
 * by contract, so there is no object name to key on and echoing raw command
 * text into an operator-facing note would leak whatever the caller inlined.
 */
export interface ForwardedRawExecution {
  /** The driver the call was made on, labelled as {@link RefusedDeclarationWrite.driver} is. */
  driver: string;
  /** How many `execute()` calls this driver saw during the guarded window. */
  count: number;
}

/**
 * One immediate-DDL call the boot forwarded, as the plan reports it —
 * `dropTable()` / `rotateShards()` ({@link DRIVER_IMMEDIATE_DDL_METHODS}).
 * Unlike a raw command, a DDL call names its object, so it is keyed like a
 * refusal: per driver/method/object, with a count.
 */
export interface ForwardedImmediateDdl {
  /** The driver the call was made on, labelled as {@link RefusedDeclarationWrite.driver} is. */
  driver: string;
  /** `dropTable` or `rotateShards`. */
  method: string;
  /** The object (table) named in the call, or `(unknown)` when the call carried none. */
  object: string;
  /** How many times this exact driver/method/object triple was forwarded. */
  count: number;
}

/**
 * The declaration boot's write guard — the mechanism behind the sentence the
 * plan's notes print when the boot is over and it held, "a plan writes
 * nothing" (#13332). The sentence is an OUTCOME, so {@link disarm} owns it,
 * under ONE rule for every path (#14053 review, R1; #14126): it is claimed
 * only when it held across everything the guard can see — every write it
 * saw was refused, nothing was forwarded rather than refused (a raw
 * `execute()`, an immediate `dropTable()`/`rotateShards()`), and nothing it
 * set out to guard refused the override (a frozen driver, an engine whose
 * `registerDriver` could not be shadowed). Each of those is NAMED in the
 * notes and withholds the unqualified line. A claim printed over a write the
 * guard let through is the defect this module exists to close, and fixing
 * one such path while leaving another reproduces it at a smaller radius —
 * which is why the rule is decided once, here, and not per path.
 *
 * ## Why the guard sits at the DRIVER, not at the plugin
 *
 * {@link composeForDeclarations} suppresses a host plugin's `start()`, and that
 * is where every seeder this repo had measured wrote from. It does NOT touch
 * `init()`, and `packages/core/src/kernel.ts` fires `kernel:ready`,
 * `kernel:bootstrapped` and `kernel:listening` unconditionally after the
 * suppressed start pass. A hook REGISTERED from `init()` therefore runs on a
 * plan, on all three — measured downstream as `driver.create` /
 * `driver.update` against `sys_ai_model` on the `apply=false` run that is a
 * control plane's mandatory human review gate.
 *
 * Neutralising `init()`-registered hooks instead would enforce a proxy for the
 * guarantee, and the proxy is neither necessary nor sufficient: a log-only
 * hook violates nothing yet would go silent exactly when an operator is
 * reading the plan before a production apply, while a write reaching the
 * driver by any other path still lands. The guarantee is about WRITES, so the
 * refusal belongs where a write happens. One choke point, phase-agnostic:
 * a phase added to the kernel tomorrow is covered on the day it ships.
 *
 * ## Why the driver INSTANCE, and not the `driver.*` service entry
 *
 * The instance is shared. `ObjectQLPlugin.start()` walks the kernel's
 * `driver.*` services (`packages/objectql/src/plugin.ts` — the discovery loop
 * lives in `start`, not `init`) and hands each one to the engine, which keys
 * its registry by `driver.name` and DISCARDS a second instance under a name it
 * already holds. So a wrapper registered in place of the service would be
 * refused by the engine and every `objectql`-mediated write would go straight
 * to the raw driver. Guarding the object itself covers both callers — the
 * plugin that resolves `driver.*` directly and the engine that writes through
 * it — because there is only ever one object, and the engine's write path is a
 * call-time property lookup on it.
 *
 * ## Why the ENGINE instance is shadowed too (#14126)
 *
 * Only the default datasource is ever published as `driver.*`; every other
 * driver reaches the engine through `engine.registerDriver` alone
 * (`DatasourceConnectionService.connect()`, `AppPlugin`'s `drivers.register`,
 * `ObjectQL.create`), and the engine's driver map is private with no public
 * enumerator. The same in-place technique answers it: `registerDriver` is a
 * prototype method on an ordinary, extensible instance that every caller
 * reaches by a call-time property lookup on the object the kernel publishes
 * (measured on `ObjectQL`: no `freeze`/`seal`, no bound copy of the method
 * anywhere in the repo's runtime), so an own property on that instance is
 * what they all call. The shadow arms the driver instance FIRST and then
 * forwards the SAME instance to the engine's own method — never a wrapper in
 * its place, never a second registration under a held name (the engine keeps
 * the first and discards the second; identity decides) — and `disarm()`
 * deletes the own property so the instance resolves through its prototype
 * again. Drivers the engine already held when the guard armed are reached
 * through its public accessors (the default by name, the rest via the
 * objects that resolve to them); the module header's census states what that
 * cannot reach.
 *
 * ## What a refusal does, and why it does not throw
 *
 * `context.trigger()` dispatches boot hooks PROPAGATING
 * (`packages/core/src/hook-dispatch.ts`): a handler that throws aborts the
 * bootstrap. Throwing here would turn "your plugin wrote during a dry run"
 * into "you cannot get a plan at all" — on the command whose whole job is to
 * be read before a production apply. So a refused write returns a benign,
 * contract-shaped value, and the run says so out loud: one `console.warn` per
 * driver/method/object triple, plus a line in the composition `notes` the plan
 * prints and the `--json` payload carries. Nothing is hidden; the operator
 * gets both the plan and the list of writes their stack attempted.
 */
export interface DeclarationBootWriteGuard {
  /**
   * Compose this into the boot's plugin list. It arms in Phase 1 — ordered
   * after `DefaultDatasourcePlugin`, which is what registers `driver.*` — and
   * re-scans in Phase 2 so a driver registered by a later `init()` is covered
   * before any hook phase can fire. Both scans also shadow `registerDriver`
   * on the engine the kernel publishes, so a driver registered at ANY later
   * point of the boot is armed on arrival (#14126).
   */
  readonly plugin: unknown;
  /** Every refusal recorded so far. */
  readonly refusals: readonly RefusedDeclarationWrite[];
  /**
   * Every boot-window `execute()` call seen so far, per driver — forwarded
   * and reported rather than refused ({@link DRIVER_RAW_EXECUTION_METHODS}).
   * Non-empty means the run's notes must not (and do not) claim an
   * unqualified "a plan writes nothing".
   */
  readonly rawExecutions: readonly ForwardedRawExecution[];
  /**
   * Every boot-window `dropTable()` / `rotateShards()` call seen so far —
   * forwarded and reported rather than refused
   * ({@link DRIVER_IMMEDIATE_DDL_METHODS}). Non-empty means the run's notes
   * must not (and do not) claim an unqualified "a plan writes nothing".
   */
  readonly immediateDdl: readonly ForwardedImmediateDdl[];
  /**
   * The kernel service names under which the guard found — and is currently
   * shadowing `registerDriver` on — an engine instance, one entry per
   * distinct instance (`objectql` and `data` are one object, so one entry).
   * Empty on an embedder with no data plane, and after {@link disarm}.
   * Exposed so a pin can assert the shadow is a fact of THIS boot rather
   * than an assumption about it.
   */
  readonly shadowedEngines: readonly string[];
  /**
   * Restore every guarded driver — and every shadowed engine — to the
   * methods it had, and return the line
   * for {@link SchemaMigrationComposition.notes} — or `null` when there is
   * nothing to report, so a boot in which nothing tried to write renders
   * byte-identically to before this existed.
   *
   * Called once, by `bootSchemaStack`, the moment the kernel bootstrap
   * returns: everything after that point is work the command was asked for
   * (`apply`'s confirmed DDL flush, the #13028 coverage pass), and it must not
   * meet a guard meant for the boot.
   */
  disarm(): string | null;
}

/** What a refused call hands back — shaped like the contract's return value. */
function refusalValue(method: string, args: readonly unknown[]): unknown {
  const copy = (v: unknown): Record<string, unknown> =>
    (v && typeof v === 'object' ? { ...(v as Record<string, unknown>) } : {});
  switch (method) {
    // Echo the caller's own payload rather than inventing an identity: a
    // fabricated id is a second untruth, and a caller that reads one back
    // gets nothing from a database that was never written.
    case 'create':
    case 'upsert':
      return copy(args[1]);
    case 'update':
      return { ...copy(args[2]), id: args[1] };
    case 'delete':
      return false; // the contract's "not found"
    case 'bulkCreate':
      return Array.isArray(args[1]) ? args[1].map(copy) : [];
    case 'bulkUpdate':
      return Array.isArray(args[1])
        ? args[1].map((u: any) => ({ ...copy(u?.data), id: u?.id }))
        : [];
    case 'updateMany':
    case 'deleteMany':
      return 0; // rows affected
    case 'bulkDelete':
    default:
      return undefined;
  }
}

/**
 * Build the guard. See {@link DeclarationBootWriteGuard} for the seam and the
 * reasoning; this function only assembles it.
 */
export function createDeclarationBootWriteGuard(): DeclarationBootWriteGuard {
  const refusals = new Map<string, RefusedDeclarationWrite>();
  const rawExecutions = new Map<string, ForwardedRawExecution>();
  const immediateDdl = new Map<string, ForwardedImmediateDdl>();
  /**
   * Guarded instance -> member -> the own descriptor it had, `undefined` when
   * it had none. Drivers AND engines: the restore is the same act for both.
   */
  const armed = new Map<object, Map<string, PropertyDescriptor | undefined>>();
  /** Driver members a runtime refused to let us guard — reported, never swallowed. */
  const unguardable = new Set<string>();
  /** Engines whose `registerDriver` refused the shadow — likewise reported. */
  const unshadowable = new Set<string>();
  /** Engine instance -> the service name it was reached through. */
  const shadowedEngines = new Map<object, string>();
  const warned = new Set<string>();
  const warnedExec = new Set<string>();
  const warnedDdl = new Set<string>();

  /**
   * The object a call names. Row writes take the object NAME first;
   * driver-sql's `rotateShards(objectDef, nowMs)` takes the object
   * DEFINITION, so its name is read off that.
   */
  const objectOf = (args: readonly unknown[]): string => {
    const first = args[0];
    if (typeof first === 'string') return first;
    const name = (first as { name?: unknown } | null | undefined)?.name;
    return typeof name === 'string' ? name : '(unknown)';
  };

  /**
   * Install `value` as an own property shadowing `method` on `target`,
   * remembering what was there so {@link disarm} can put it back. `true`
   * when the shadow is in place — including when it already was.
   */
  const shadow = (
    label: string,
    target: Record<string, unknown>,
    method: string,
    value: (...args: unknown[]) => unknown,
    refused: Set<string>,
  ): boolean => {
    let saved = armed.get(target);
    if (!saved) {
      saved = new Map<string, PropertyDescriptor | undefined>();
      armed.set(target, saved);
    }
    if (saved.has(method)) return true;                     // already guarded
    if (typeof target[method] !== 'function') return false; // member this instance lacks
    const original = Object.getOwnPropertyDescriptor(target, method);
    try {
      Object.defineProperty(target, method, {
        value,
        writable: true,
        configurable: true,
        // Prototype methods are non-enumerable; an own property that shadows
        // one must not start showing up in `for…in` / spread.
        enumerable: original?.enumerable ?? false,
      });
    } catch {
      // A frozen or non-configurable instance. The guarantee cannot be made
      // for it, and saying so beats a silent hole — it is named in the notes
      // and withholds the outcome line.
      refused.add(`${label}.${method}`);
      return false;
    }
    saved.set(method, original);
    return true;
  };

  const refuse = (driverName: string, method: string) =>
    async function refusedWrite(...args: unknown[]): Promise<unknown> {
      const object = objectOf(args);
      const key = `${driverName}|${method}|${object}`;
      const seen = refusals.get(key);
      if (seen) seen.count += 1;
      else refusals.set(key, { driver: driverName, method, object, count: 1 });
      if (!warned.has(key)) {
        warned.add(key);
        console.warn(
          `[migrate] ⚠ Refused ${method}() on ${object} via ${driverName}: a declaration `
          + 'boot refuses row writes. The plugin that issued it registers a writing hook '
          + 'outside start() — move the write into start(), or out of the boot path.',
        );
      }
      return refusalValue(method, args);
    };

  /**
   * The escape hatch is forwarded, never refused — see
   * {@link DRIVER_RAW_EXECUTION_METHODS} for the weighed reason — but it is
   * COUNTED and SAID: the one unacceptable outcome is a write landing through
   * `execute()` while the run prints an unqualified "a plan writes nothing".
   */
  const forwardRawExecution = (
    driverName: string,
    original: (...args: unknown[]) => unknown,
    target: object,
  ) =>
    function forwardedExecute(this: unknown, ...args: unknown[]): unknown {
      const seen = rawExecutions.get(driverName);
      if (seen) seen.count += 1;
      else rawExecutions.set(driverName, { driver: driverName, count: 1 });
      if (!warnedExec.has(driverName)) {
        warnedExec.add(driverName);
        console.warn(
          `[migrate] ⚠ Raw execute() called via ${driverName} during the declaration boot. `
          + 'A raw command cannot be classified as read or write, so it was FORWARDED, not '
          + 'refused — if it wrote, this boot wrote, and the plan\'s notes say so. Issue row '
          + 'writes through the contract methods (which a declaration boot refuses and '
          + 'reports), or move raw commands out of the boot path.',
        );
      }
      return Reflect.apply(original, this ?? target, args);
    };

  /**
   * Immediate DDL is forwarded, never refused — see
   * {@link DRIVER_IMMEDIATE_DDL_METHODS} for the weighed reason — and, like
   * `execute()`, it is COUNTED and SAID: the DDL executed, and the run's
   * notes must not claim otherwise.
   */
  const forwardImmediateDdl = (
    driverName: string,
    method: string,
    original: (...args: unknown[]) => unknown,
    target: object,
  ) =>
    function forwardedDdl(this: unknown, ...args: unknown[]): unknown {
      const object = objectOf(args);
      const key = `${driverName}|${method}|${object}`;
      const seen = immediateDdl.get(key);
      if (seen) seen.count += 1;
      else immediateDdl.set(key, { driver: driverName, method, object, count: 1 });
      if (!warnedDdl.has(driverName)) {
        warnedDdl.add(driverName);
        console.warn(
          `[migrate] ⚠ ${method}() on ${object} called via ${driverName} during the declaration boot. `
          + 'Immediate DDL is not held back by the schema deferral, so it was FORWARDED, not '
          + 'refused — it executed, this boot changed the physical schema, and the plan\'s notes '
          + 'say so. Move DDL out of the boot path, or behind the served boot it belongs to.',
        );
      }
      return Reflect.apply(original, this ?? target, args);
    };

  const armDriver = (label: string, driver: unknown): void => {
    if (!driver || typeof driver !== 'object') return;
    const target = driver as Record<string, unknown>;
    for (const method of DRIVER_ROW_WRITE_METHODS) {
      shadow(label, target, method, refuse(label, method), unguardable);
    }
    for (const method of DRIVER_RAW_EXECUTION_METHODS) {
      const original = target[method];
      if (typeof original !== 'function') continue;
      shadow(
        label, target, method,
        forwardRawExecution(label, original as (...args: unknown[]) => unknown, target),
        unguardable,
      );
    }
    for (const method of DRIVER_IMMEDIATE_DDL_METHODS) {
      const original = target[method];
      if (typeof original !== 'function') continue;
      shadow(
        label, target, method,
        forwardImmediateDdl(label, method, original as (...args: unknown[]) => unknown, target),
        unguardable,
      );
    }
  };

  /** How a driver reached through the engine is labelled — `engine.<driver.name>`. */
  const engineLabel = (driver: unknown): string => {
    const name = (driver as { name?: unknown } | null | undefined)?.name;
    return `engine.${typeof name === 'string' && name.length > 0 ? name : '(unnamed)'}`;
  };

  /**
   * Arm what the engine ALREADY holds, through the accessors it makes
   * public: the default by name, and every driver a registered object
   * resolves to. Read-only probes — `getDriverForObject` swallows its own
   * resolution errors and records nothing. Idempotent, so the Phase 2 re-scan
   * reaches the objects host `init()`s declared without re-arming anything.
   */
  const armHeldDrivers = (engine: Record<string, unknown>): void => {
    const e = engine as {
      getDefaultDriverName?: () => unknown;
      getDriverByName?: (name: string) => unknown;
      getDriverForObject?: (name: string) => unknown;
      registry?: { getAllObjects?: () => unknown };
    };
    try {
      const name = e.getDefaultDriverName?.();
      if (typeof name === 'string') armDriver(`engine.${name}`, e.getDriverByName?.(name));
    } catch {
      /* an accessor that throws holds nothing this guard can reach */
    }
    if (typeof e.getDriverForObject !== 'function') return;
    let objects: unknown;
    try {
      objects = e.registry?.getAllObjects?.();
    } catch {
      return;
    }
    if (!Array.isArray(objects)) return;
    for (const obj of objects) {
      const objectName = (obj as { name?: unknown } | null | undefined)?.name;
      if (typeof objectName !== 'string') continue;
      let driver: unknown;
      try {
        driver = e.getDriverForObject(objectName);
      } catch {
        continue;
      }
      armDriver(engineLabel(driver), driver);
    }
  };

  /**
   * Shadow `registerDriver` on the engine instance the kernel publishes, so a
   * driver registered by any path — `DatasourceConnectionService.connect()`,
   * `AppPlugin`'s `drivers.register`, `ObjectQL.create` — is armed on
   * arrival. The SAME instance is forwarded: the engine discards a second
   * instance under a held name, so identity is what keeps the engine's
   * registry and the guard's coverage the same set.
   */
  const shadowEngine = (serviceName: string, engine: unknown): void => {
    if (!engine || typeof engine !== 'object') return;
    if (shadowedEngines.has(engine)) return; // `objectql` and `data` are one instance
    const target = engine as Record<string, unknown>;
    const original = target.registerDriver;
    if (typeof original !== 'function') return; // not an engine that registers drivers
    const installed = shadow(
      serviceName,
      target,
      'registerDriver',
      function guardedRegisterDriver(this: unknown, ...args: unknown[]): unknown {
        // Arm BEFORE forwarding: the engine's write path is a call-time
        // lookup on the instance, and a hook may write in the same tick the
        // registration returns.
        armDriver(engineLabel(args[0]), args[0]);
        return Reflect.apply(original as (...a: unknown[]) => unknown, this ?? target, args);
      },
      unshadowable,
    );
    if (!installed) return; // named in `unshadowable`; the outcome line is withheld
    shadowedEngines.set(engine, serviceName);
    armHeldDrivers(target);
  };

  const scan = (ctx: any): void => {
    const services: Map<string, unknown> | undefined = ctx?.getServices?.();
    if (!services || typeof services.entries !== 'function') return;
    // `driver.*` FIRST, so the default keeps the label it always had; the
    // engine's own view of that instance is then already armed and skipped.
    for (const [name, service] of services.entries()) {
      if (typeof name === 'string' && name.startsWith('driver.')) armDriver(name, service);
    }
    for (const [name, service] of services.entries()) {
      if ((ENGINE_SERVICES as readonly string[]).includes(name)) shadowEngine(name, service);
    }
  };

  const plugin = {
    name: 'com.objectstack.cli.declaration-boot-write-guard',
    version: '1.0.0',
    /**
     * Ordering, not optionality — the same reason `DeferSchemaDdlPlugin`
     * declares it. `resolvePluginOrder` is a DFS in registration order, so
     * naming the plugin that registers `driver.*` puts our `init()` after it
     * and (because this guard is composed ahead of every host plugin) before
     * any host `init()` can reach a driver. `optionalDependencies` rather than
     * `dependencies` so a stack assembled without that plugin still boots.
     */
    optionalDependencies: ['com.objectstack.runtime.default-datasource'],
    init: async (ctx: any): Promise<void> => { scan(ctx); },
    /**
     * Re-scan in Phase 2. Host `start()`s are suppressed and the hook phases
     * are still ahead, so this is the last point before any host code can run
     * — and it catches a driver registered by an `init()` ordered after ours.
     */
    start: async (ctx: any): Promise<void> => { scan(ctx); },
  };

  const describe = (): string | null => {
    const parts: string[] = [];
    // ONE rule for every path (#14126): the flat claim is printed only when it
    // held across everything the guard can see — nothing forwarded rather
    // than refused (raw execute(), immediate DDL) and nothing it set out to
    // guard refused the override. Each is named below and withholds the
    // sentence; a claim over a write the guard let through is the defect
    // (#14053 review, R1).
    const writesNothingHeld =
      rawExecutions.size === 0 && immediateDdl.size === 0
      && unguardable.size === 0 && unshadowable.size === 0;
    if (refusals.size > 0) {
      const total = [...refusals.values()].reduce((n, r) => n + r.count, 0);
      const detail = [...refusals.values()]
        .map((r) => `${r.method}() on ${r.object}${r.count > 1 ? ` x${r.count}` : ''}`)
        .join(', ');
      parts.push(
        `Refused ${total} write(s) during the declaration boot`
        + `${writesNothingHeld ? ' — a plan writes no row or table' : ''}: ${detail}. `
        + 'A plugin in this stack registers a writing hook outside start(); what this run '
        + 'reports is unaffected, but that write WOULD have landed on a served boot of the same stack.',
      );
    }
    if (rawExecutions.size > 0) {
      const total = [...rawExecutions.values()].reduce((n, r) => n + r.count, 0);
      const detail = [...rawExecutions.values()]
        .map((r) => `${r.count} via ${r.driver}`)
        .join(', ');
      parts.push(
        `Raw execute() was called ${total} time(s) during the declaration boot (${detail}) and `
        + 'FORWARDED, not refused: a raw command is opaque to this guard — the contract admits '
        + 'any native shape, and SQL text cannot be classified as read-vs-write reliably — so '
        + 'whether this boot wrote is NOT verified, and this run does NOT claim to have '
        + 'written nothing. If those commands only read, no row or table was written; if one wrote, it '
        + 'landed. Issue row writes through the contract methods (refused and reported here), '
        + 'or move raw commands out of the boot path.',
      );
    }
    if (immediateDdl.size > 0) {
      const total = [...immediateDdl.values()].reduce((n, d) => n + d.count, 0);
      const detail = [...immediateDdl.values()]
        .map((d) => `${d.method}() on ${d.object} via ${d.driver}${d.count > 1 ? ` x${d.count}` : ''}`)
        .join(', ');
      parts.push(
        `Immediate DDL was called ${total} time(s) during the declaration boot (${detail}) and `
        + 'FORWARDED, not refused: dropTable()/rotateShards() are not held back by the schema '
        + 'deferral, so those calls EXECUTED — this boot changed the physical schema, and this run '
        + 'does NOT claim to have written nothing. A plugin in this stack issues DDL from a hook that '
        + 'runs on a plan; move it out of the boot path, or behind the served boot it belongs to.',
      );
    }
    if (unguardable.size > 0) {
      parts.push(
        `Could NOT guard ${[...unguardable].sort().join(', ')} — the driver refused the override, `
        + 'so calls through those members were neither refused nor reported on this run, and this '
        + 'run does NOT claim to have written nothing.',
      );
    }
    if (unshadowable.size > 0) {
      parts.push(
        `Could NOT shadow ${[...unshadowable].sort().join(', ')} — the engine refused the override, `
        + 'so drivers registered through it during this boot were neither guarded nor reported, and '
        + 'this run does NOT claim to have written nothing.',
      );
    }
    return parts.length > 0 ? parts.join(' ') : null;
  };

  return {
    plugin,
    get refusals(): readonly RefusedDeclarationWrite[] { return [...refusals.values()]; },
    get rawExecutions(): readonly ForwardedRawExecution[] { return [...rawExecutions.values()]; },
    get immediateDdl(): readonly ForwardedImmediateDdl[] { return [...immediateDdl.values()]; },
    get shadowedEngines(): readonly string[] { return [...shadowedEngines.values()]; },
    disarm(): string | null {
      for (const [target, saved] of armed) {
        for (const [method, original] of saved) {
          if (original) Object.defineProperty(target, method, original);
          else delete (target as Record<string, unknown>)[method];
        }
      }
      armed.clear();
      shadowedEngines.clear();
      return describe();
    },
  };
}

/** Whether `plugins` already carries a `PlatformObjectsPlugin` — `serve` 5c's test. */
function hasPlatformObjects(plugins: readonly unknown[]): boolean {
  return plugins.some(
    (p: any) => p?.name === 'com.objectstack.platform-objects'
      || p?.constructor?.name === 'PlatformObjectsPlugin',
  );
}

/**
 * What the composed boot could and could NOT examine (#13028).
 *
 * `managedTables` alone cannot answer that. The count is read off ONE driver —
 * the one `findSqlDriver()` resolves — and a composed host brings its own
 * engine/driver pair, so a plan can report a healthy-looking number while most
 * of the deployment's objects sit on an engine nobody diffed, or on no driver
 * at all. Measured on ObjectOS Cloud's staging control plane before this
 * card: 36 host plugins composed, ~80 `sys_*` tables declared, **8** examined,
 * every signal green.
 *
 * So the plan reports its own boundary. Every field here is a count of objects,
 * not of plugins: which plugin an object came from is not observable at this
 * seam (a manifest registration carries a package id, not a plugin instance),
 * and inventing that attribution would be a second thing that reads like
 * coverage.
 */
export interface SchemaMigrationCoverage {
  /** Objects the composed boot's engine registry holds — the deployment's declared set. */
  registeredObjects: number;
  /** Of those, the ones now bound to the driver this plan diffs. */
  examinedObjects: number;
  /**
   * `registeredObjects - examinedObjects` — declared, and NOT covered by the
   * plan below. Non-zero means the plan is PARTIAL, whatever its findings say.
   */
  unexaminedObjects: number;
  /** Why each unexamined object is unexamined, so the number is actionable. */
  reasons: {
    /** Federated (external) objects — no managed table, correctly out of scope. */
    federated: number;
    /** No driver claims them: `getDriverForObject()` answered nothing. */
    unbound: number;
    /** Their driver cannot register object metadata (a non-SQL driver). */
    unsupported: number;
    /** Bound to a DIFFERENT driver than the one this plan diffs. */
    otherDriver: number;
    /** Their driver REFUSED the registration — the loud one; see `notes`. */
    failed: number;
  };
}

export interface SchemaMigrationComposition {
  /** Plugins to register after the data stack, in order. */
  plugins: unknown[];
  /** The host config that was composed, or `null` when none was found. */
  hostConfigPath: string | null;
  /**
   * Did that config actually load? `false` means a config EXISTS and this boot
   * could not read it — the one state in which the object set is smaller than
   * the deployment's for a reason that is nobody's intent. Kept apart from
   * `hostConfigPath === null` (no config at all, a legitimate shape) because a
   * consumer asserting coverage cannot tell those two apart from a table count:
   * both raise it above the artifact-less baseline, only one of them means the
   * plan covers the deployment.
   */
  hostConfigLoaded: boolean;
  /**
   * The underlying failure, when `hostConfigPath !== null && !hostConfigLoaded`
   * — the message the load threw, carried structurally so the commands can NAME
   * it in their refusal (#12953) instead of re-parsing the prose in `notes`.
   * `null` on every other shape, including a config that loaded.
   */
  hostConfigError: string | null;
  /**
   * [#22580] Does the composed object set MIRROR what this deployment's
   * `os serve` boot registers? Recorded once, by the code that decides it, so
   * a consumer that needs the answer reads it here rather than re-deriving it.
   *
   * `mirrored: true` exactly when {@link composeServedPlatform} composed what
   * `serve` mounts around a stack this boot could read: a host config that
   * loaded, or a compiled artifact with no config. That is the set
   * `commands/migrate/plan.boot-parity.integration.test.ts` holds equal to a
   * real `os serve` boot's, per app shape. Otherwise `reason` says why not:
   *
   *  - `not-composed`: the boot did not ask for the host composition
   *    (`composeHostStack` off), so the set is the data stack alone;
   *  - `nothing-to-compose`: neither a host config nor a compiled artifact, so
   *    there is no deployment here to mirror;
   *  - `config-unloadable`: the host config exists and did not load (#12953);
   *  - `stack-only`: the caller did not ask for what `serve` mounts around the
   *    stack (`servedPlatform`), so its auth family and capability providers
   *    are not in the set.
   *
   * ⛔ Not a second reading of {@link hostConfigLoaded}: that is `false` on a
   * project with a compiled artifact and no config too, which mirrors the
   * served boot once the served platform is composed (#22506).
   */
  servedBoot:
    | { readonly mirrored: true }
    | {
        readonly mirrored: false;
        readonly reason: 'not-composed' | 'nothing-to-compose' | 'config-unloadable' | 'stack-only';
      };
  /**
   * One line per thing this composition did or could not do, for the command to
   * print. Empty when nothing was composed, so a project with neither a config
   * nor an artifact produces byte-identical output to before this existed.
   */
  notes: string[];
  /**
   * One line per plugin this boot left out: one it cannot compose, when the
   * caller asked for that instead of a refusal (`leaveOutUncomposable`), and an
   * installed plugin that was refused, is disabled or waits for its uninstall
   * (`installedPlugins`). Absent when it left none out.
   */
  notComposed?: string[];
  /**
   * The boundary of what this plan examined (#13028) — `null` until the boot
   * has started and {@link measureComposedCoverage} has run, and `null`
   * forever on a boot that composed nothing, so an artifact-less, config-less
   * run renders byte-identically to before any of this existed.
   */
  coverage: SchemaMigrationCoverage | null;
  /**
   * The declaration boot's write guard (#13332), when this composition armed
   * one — `undefined` on a boot that composed nothing, so an artifact-less,
   * config-less run is untouched. `bootSchemaStack` calls
   * {@link DeclarationBootWriteGuard.disarm} the moment the kernel bootstrap
   * returns and appends the line it hands back to {@link notes}.
   */
  writeGuard?: DeclarationBootWriteGuard;
  /** The line {@link writeGuard}'s disarm answered, also in {@link notes}; absent when it had nothing to report. */
  writeGuardNote?: string;
  /**
   * What the declaration boot held back from host code (#21054) — the
   * post-declaration hooks its `init()`s asked for, and the config's
   * `onEnable`. `undefined` on a boot that composed nothing, like
   * {@link writeGuard}; `bootSchemaStack` appends its
   * {@link DeclarationBootLifecycle.describe} line to {@link notes} once the
   * kernel bootstrap returns.
   */
  lifecycle?: DeclarationBootLifecycle;
  /**
   * [#22371] What the auth gate answered when the caller asked for the
   * security plugin `os serve` composes behind it (`authGatedSecurity`) —
   * `undefined` when it did not ask. `composed: false` names the gate's reason,
   * or `config-unloadable` when the host config exists and could not be read,
   * so the gate had nothing to read.
   */
  securityPlugin?:
    | { readonly composed: true }
    | { readonly composed: false; readonly reason: PlatformAuthSkipReason | 'config-unloadable' };
  /**
   * [#44895] The packages installed on the deployment, when the caller asked
   * for them (`installedPackages`) — `undefined` when it did not. Read its
   * `reading` once the boot is over; a package it names under `notRead` is
   * missing from the composed set.
   */
  installedPackages?: InstalledPackagesProbe;
  /**
   * [#46124] Set once the boot is up, on a data command's boot that composed
   * the installed apps with no project beside them: what its database holds that
   * none of them declares (`measureInstalledAppsAlone`).
   */
  installedAppsAlone?: InstalledAppsAlone;
  /** Where the plugins `os plugin install` installed were read from, when the caller asked for them (`installedPlugins`). */
  installedPlugins?: InstalledPluginsReading;
}

const NOTHING_COMPOSED: SchemaMigrationComposition = Object.freeze({
  plugins: [],
  hostConfigPath: null,
  hostConfigLoaded: false,
  hostConfigError: null,
  servedBoot: { mirrored: false, reason: 'nothing-to-compose' },
  notes: [],
  coverage: null,
}) as SchemaMigrationComposition;

/**
 * How a `requires`-supplied provider is constructed on a declaration boot
 * (#21732), keyed by the capability token `Serve.CAPABILITY_PROVIDERS` names it
 * under. A token with no row here is never booted by this composition.
 *
 * One row today, because one provider is a hard dependency of shipped plugins:
 * every connector (`connector-rest`, `-openapi`, `-mcp`, `-slack`) declares
 * `dependencies = ['com.objectstack.service-automation']`, and the kernel
 * refuses to order a plugin whose dependency is absent. The automation
 * service is taken INERT, the posture the data-migration arm already uses
 * (`./data-migration-plugins.ts`): `armRuntime: false` brings the engine and
 * its node registry up and then registers no flow, binds no trigger or job,
 * materializes no connector and resumes no suspended run — a migration is not
 * a second server. Its suspended-run store is left at the default on purpose:
 * in inert mode that store is never attached (the start pass returns first),
 * and the default is what makes its `init()` declare `sys_automation_run` /
 * `sys_flow_dispatch` beside `sys_flow_credential` — the tables `os serve`
 * creates for this capability, so the plan covers them. `packageRoot` mirrors
 * `serve`'s own argument for this token.
 *
 * ⛔ A row is a measured posture, never a guess: a provider whose `start()`
 * arms or writes cannot be added here without saying how this boot keeps it
 * from doing so.
 */
const DECLARATION_PROVIDER_POSTURES: Readonly<Record<string, (ctx: { packageRoot: string }) => unknown>> =
  Object.freeze({
    automation: ({ packageRoot }: { packageRoot: string }) => ({ armRuntime: false, packageRoot }),
  });

/** One plugin's `name` and hard `dependencies`, read the way the kernel reads them. */
function pluginName(p: unknown): string | undefined {
  const name = (p as { name?: unknown } | null | undefined)?.name;
  return typeof name === 'string' ? name : undefined;
}
function hardDependencies(p: unknown): string[] {
  const deps = (p as { dependencies?: unknown } | null | undefined)?.dependencies;
  return Array.isArray(deps) ? deps.filter((d): d is string => typeof d === 'string') : [];
}

/**
 * Take out of a composition every plugin with a hard dependency nothing on the
 * boot supplies, and every plugin that depends on one taken out, each named in
 * `notComposed`. The kernel refuses to order any of them, so with this the boot
 * examines the rest where it would otherwise examine nothing. A plugin whose
 * `init()` needs the sign-in service is named there too, once the boot reaches it.
 */
export function leaveOutUnorderable(composition: SchemaMigrationComposition, others: readonly unknown[]): void {
  if (composition.lifecycle) {
    composition.lifecycle.signIn.leaveOut = (line) => { (composition.notComposed ??= []).push(line); };
  }
  for (;;) {
    const names = new Set([...others, ...composition.plugins].map(pluginName));
    const index = composition.plugins.findIndex((p) => hardDependencies(p).some((d) => !names.has(d)));
    if (index === -1) return;
    const [plugin] = composition.plugins.splice(index, 1);
    const missing = hardDependencies(plugin).filter((d) => !names.has(d));
    (composition.notComposed ??= []).push(
      `Plugin '${pluginName(plugin) ?? '(unnamed plugin)'}': it depends on ${missing.map((d) => `'${d}'`).join(', ')}, which this boot does not run.`,
    );
  }
}

/**
 * The `requires`-supplied providers a declaration boot must compose so the
 * kernel can order what it already composed (#21732).
 *
 * ## The defect
 *
 * A config asks for a platform service through `requires: [...]`, and `os serve`
 * turns each token into its provider plugin (`Serve.CAPABILITY_PROVIDERS`,
 * `serve` step 5). This composition read `config.plugins` and never
 * `requires`, so a host plugin with a HARD dependency on such a provider could
 * not be ordered: `os migrate plan` / `apply` exited 1 with
 * `Dependency 'com.objectstack.service-automation' not found for plugin
 * 'com.objectstack.connector.rest'` on a fresh blank scaffold and on
 * `examples/app-showcase`, both of which list connectors in `plugins` and
 * `automation` in `requires`.
 *
 * ## What is resolved, and why only this
 *
 * The lookup is `serve`'s: the same token table, the same exact identity match
 * ({@link Serve.providesCapability}), the same "an explicit instance in
 * `plugins` wins" rule. What is narrower is WHICH tokens are booted — only a
 * token whose provider is the missing hard dependency of something already
 * composed. Composing every declared provider would boot the tier of services
 * `serve` runs (email, storage, queue, approvals…) inside a dry run, each with
 * its own `start()`; a dependency the kernel cannot order without is the one
 * case where this boot cannot be correct without the provider. Iterated to a
 * fixed point, so a provider's own hard dependencies are resolved the same way.
 *
 * The token set searched is the config's declared `requires` plus the
 * always-on slate `serve` appends for every non-`minimal` preset
 * (`Serve.ALWAYS_ON_CAPABILITIES`) — the tokens under which a served boot of
 * this config would have mounted the provider. A dependency NO token supplies
 * is left to the kernel, whose refusal is then the same one `os serve` gives
 * for this config.
 *
 * A resolved token with no {@link DECLARATION_PROVIDER_POSTURES} row is
 * REFUSED here, by name, rather than booted with a posture nobody measured:
 * absence must be loud, and the refusal names the plugin, its dependency and
 * the token, which the kernel's own message cannot.
 */
export async function resolveRequiredProviders(opts: {
  requires: unknown;
  composed: readonly unknown[];
  packageRoot: string;
}): Promise<{ plugins: unknown[]; notes: string[] }> {
  // Nothing unordered, nothing to resolve — and `serve`'s module (the whole
  // command) is not loaded for the configs that never needed it.
  const composedNames = new Set(opts.composed.map(pluginName));
  if (!opts.composed.some((p) => hardDependencies(p).some((d) => !composedNames.has(d)))) {
    return { plugins: [], notes: [] };
  }
  const { default: Serve } = await import('../commands/serve.js');
  const declared = Array.isArray(opts.requires)
    ? opts.requires.filter((t): t is string => typeof t === 'string')
    : [];
  const tokens = [...new Set([...declared, ...Serve.ALWAYS_ON_CAPABILITIES])];

  const plugins: unknown[] = [];
  const notes: string[] = [];
  const all = (): unknown[] => [...opts.composed, ...plugins];

  for (;;) {
    const names = new Set(all().map(pluginName).filter((n): n is string => n !== undefined));
    let next: { owner: string; dependency: string; token: string } | undefined;
    for (const p of all()) {
      for (const dependency of hardDependencies(p)) {
        if (names.has(dependency)) continue;
        // A dependency NO token supplies is left to the kernel — `os serve`
        // refuses this config the same way.
        const token = tokens.find((t) => {
          const spec = Serve.CAPABILITY_PROVIDERS[t];
          // `serve`'s explicit-wins rule: a provider already composed (under
          // its class name, say) is never mounted a second time.
          return spec !== undefined
            && spec.identities.includes(dependency)
            && !Serve.providesCapability(all(), spec.identities);
        });
        if (token) { next = { owner: pluginName(p) ?? '(unnamed plugin)', dependency, token }; break; }
      }
      if (next) break;
    }
    if (!next) break;
    const { owner, dependency, token } = next;
    const spec = Serve.CAPABILITY_PROVIDERS[token]!;

    const posture = DECLARATION_PROVIDER_POSTURES[token];
    if (!posture) {
      throw new Error(
        `Plugin '${owner}' depends on '${dependency}', which \`requires: ['${token}']\` `
        + `supplies under \`os serve\`, but the schema-migration boot has no declaration posture for '${token}' `
        + '— composing it would run its start() inside a dry run. Add the plugin explicitly to `plugins`, '
        + `or report that '${token}' needs a declaration posture in the CLI's schema-migration composition.`,
      );
    }
    const mod = (await import(/* webpackIgnore: true */ spec.pkg)) as Record<string, unknown>;
    const Ctor = mod[spec.export] as (new (arg: unknown) => unknown) | undefined;
    if (typeof Ctor !== 'function') {
      throw new Error(`Capability "${token}": ${spec.pkg} did not export ${spec.export}`);
    }
    plugins.push(new Ctor(posture({ packageRoot: opts.packageRoot })));
    notes.push(
      `Composed ${spec.export} for \`requires: ['${token}']\` — '${owner}' depends on it — `
      + 'in its declaration posture (engine up, nothing armed).',
    );
  }
  return { plugins, notes };
}

/**
 * The plugins `os migrate plan` / `apply` compose on top of the standalone data
 * stack — see this module's header for what and why.
 *
 * @param basePlugins what `createStandaloneStack` already produced, read for the
 *   presence tests (an artifact-derived `AppPlugin`, a `PlatformObjectsPlugin` a
 *   host already brought).
 * @param skipSeedData mirrors the boot's own setting onto a config-derived
 *   `AppPlugin`, so the config path and the artifact path suppress the inline
 *   seed identically. `bootSchemaStack` passes `true` on every boot (#21391):
 *   no one-shot CLI boot runs the seed loader.
 */
export async function buildSchemaMigrationPlugins(opts: {
  basePlugins: readonly unknown[];
  cwd?: string;
  skipSeedData?: boolean;
  /**
   * [#22371] Also compose the security plugin `os serve` composes behind its
   * auth gate, for its declarations only — see {@link composeAuthGatedSecurity}.
   * `artifactRequires` is the compiled artifact's `requires` as the standalone
   * stack surfaced it. Unset (every caller but `os migrate
   * security-catalog-overlays`): nothing tier-gated is composed, as before.
   */
  authGatedSecurity?: { artifactRequires?: readonly string[] };
  /**
   * [#22371] The `os serve` flags this composition answers for, with `serve`'s
   * meaning — `os migrate security-catalog-overlays`' `--dev` and `--preset`:
   *
   *  - `dev`: the host config's `devPlugins` are composed after its `plugins`
   *    (`stackBootPlugins`, the merge `serve` registers), and the boot is a
   *    development one for the auth gate's secret fallback
   *    (`isDevelopmentBoot`, `@objectstack/core`);
   *  - `preset`: the tier preset the auth gate's tiers fall back to when the
   *    stack declares none (`resolveStackTiers`).
   *
   * Unset: `serve` with neither flag. Every other caller passes none.
   */
  serveFlags?: { readonly dev?: boolean; readonly preset?: string };
  /**
   * [#22506] Also compose what `os serve` mounts AROUND the stack — the auth
   * family behind its auth gate, the provider of every capability its resolver
   * mounts (the stack's `requires` and the always-on slate), and the REST API
   * plugin — each for its declarations only. See {@link composeServedPlatform}.
   * `artifactRequires` is the compiled artifact's `requires` as the standalone
   * stack surfaced it. `artifactStack` is the standalone stack's result itself,
   * which `serve` lays over the config (`mergeBootConfig`) before it reads the
   * tokens the stack's items mount (`stackItemCapabilities`): on an
   * artifact-only stack the config is empty, and the shipped items
   * (`knowledgeSources`) are on this result alone.
   *
   * Set by the commands whose subject is the deployment's whole object set.
   * Unset (`os migrate security-catalog-overlays`, which also boots
   * NON-deferred under `--apply`): a provider is composed only when a composed plugin hard-depends on it
   * (#21732), as before.
   */
  servedPlatform?: {
    artifactRequires?: readonly string[];
    artifactStack?: object;
    /** List an AI plugin only `os serve` would mount as not composed, instead of refusing the config. */
    leaveOutAutoInjectedAi?: boolean;
  };
  /**
   * [#44895] Also register the packages installed on the running deployment
   * (the install-local ledger), as the served boot does on `kernel:ready`, and
   * write nothing. Read through the door composed here, or through the one
   * `serve` would mount when {@link servedPlatform} did not compose it (#44990).
   */
  installedPackages?: boolean;
  /** [#44990] With {@link installedPackages}: connect their declared datasources too, on a boot that reads or plans those. */
  connectInstalledDatasources?: boolean;
  /**
   * [#44990] With {@link installedPackages}: this boot plans tables (`plan`,
   * `apply`, `unmapped-columns`), so with neither a host config nor a compiled
   * artifact it composes nothing and names each installed package as not
   * examined. [#46124] Every other boot composes the installed packages there.
   */
  plansTables?: boolean;
  /**
   * Also compose the plugins `os plugin install` installed, which `os serve`
   * registers after the config's `plugins` (`registerInstalledPlugins`): loaded
   * and verified by the same loader, composed as a config plugin is. Reads
   * only: a pending uninstall stays pending. One that is refused, disabled or
   * waiting for its uninstall is a line in
   * {@link SchemaMigrationComposition.notComposed}, which the caller reports.
   */
  installedPlugins?: boolean;
}): Promise<SchemaMigrationComposition> {
  const cwd = opts.cwd ?? process.cwd();
  const hostConfigPath = findHostConfig(cwd);
  const hasArtifactApp = opts.basePlugins.some(isAppPluginLike);
  // #21054 — what this boot holds back from host code, recorded so the plan
  // can say so. See {@link DeclarationBootLifecycle}.
  const lifecycle = createDeclarationBootLifecycle();
  const installed = opts.installedPlugins ? await readInstalledPlugins(lifecycle, opts.skipSeedData ?? false) : null;

  // Neither a host config nor a compiled artifact: there is no deployment here
  // to mirror, and the five-table data stack is the honest answer. Returning
  // early — rather than composing the platform floor anyway — is what keeps an
  // artifact-less, config-less run byte-identical to the one before this card.
  // [#22371] Unless the caller asked for the auth-gated security plugin: a
  // bare `os serve` composes it on such a project too, and its shipped sets
  // are package-held names there as anywhere.
  // Or unless plugins are installed, or the caller asked for the installed
  // packages: a bare `os serve` or `os start` registers both kinds too.
  const anyInstalled = installed !== null && installed.load.loaded.length + installed.load.refused.length + installed.leftOut.length > 0;
  if (!hostConfigPath && !hasArtifactApp && !opts.authGatedSecurity && !anyInstalled) {
    if (!opts.installedPackages) return NOTHING_COMPOSED;
    // [#44990] ⛔ Not for a boot that plans tables (`plan`, `apply`,
    // `unmapped-columns`): run from a wrong directory it would list the columns
    // the project adds to the platform's tables as orphaned, to be dropped. Each
    // install record is named as not examined there. [#46124] A command that
    // reads or rewrites rows drops nothing, so it goes on over the installed
    // apps: what a run from a wrong directory leaves out is measured once the
    // boot is up ({@link SchemaMigrationComposition.installedAppsAlone}).
    if (opts.plansTables) {
      return { ...NOTHING_COMPOSED, installedPackages: { plugin: null, reading: await uncomposedInstalledPackagesReading() } };
    }
  }

  // #13332 — armed FIRST, so its `init()` is ordered ahead of every host
  // plugin's: `resolvePluginOrder` is a DFS in registration order, and a host
  // `init()` that writes directly is only refused if the guard is already on
  // the driver by the time it runs. See {@link DeclarationBootWriteGuard}.
  const writeGuard = createDeclarationBootWriteGuard();
  const plugins: unknown[] = [writeGuard.plugin];
  const notes: string[] = [];
  const notComposed: string[] = [];
  let hostConfigLoaded = false;
  let hostConfigError: string | null = null;
  // [#22580] Whether this set mirrors the served boot — set below where each
  // answer is decided: the catch that finds the config unloadable, and the
  // branch that composes what `serve` mounts around the stack.
  let servedBoot: SchemaMigrationComposition['servedBoot'] = !hostConfigPath && !hasArtifactApp
    ? { mirrored: false, reason: 'nothing-to-compose' }
    : { mirrored: false, reason: 'stack-only' };
  // #21732 — the config's capability declarations, read off the same loaded
  // config the plugins came from. See {@link resolveRequiredProviders}.
  let loadedRequires: unknown;
  // [#22371] The loaded config and its own plugins, for the auth gate below.
  let loadedConfig: unknown;
  let loadedHostPlugins: readonly unknown[] = [];
  // Why `serve` mounts no sign-in here, `null` when it does, unset when this boot did not ask its gate.
  let signInSkipped: PlatformAuthSkipReason | null | undefined;

  if (hostConfigPath) {
    try {
      // Imported here rather than at module scope: `loadConfig` pulls in
      // `bundle-require`/esbuild, and oclif `import()`s every command module on
      // every CLI invocation (see `schema-migrate.ts`'s lazy-import note).
      const { loadConfig } = await import('./config.js');
      const { config } = await loadConfig(hostConfigPath);
      // [#22506] The pinyin-search decision `serve` stamps from THIS config's
      // locales (`stampSearchPinyinEnabled`, `@objectstack/types` — the one
      // helper both boots call, #3955). `createStandaloneStack` stamps from a
      // compiled artifact only, so a config-only project planned a schema view
      // without the `__search` companion columns its boot provisions, and listed
      // every one of them as a destructive drop. Stamped before the kernel
      // starts, where every registry reads it.
      stampSearchPinyinEnabled((config as { i18n?: unknown } | null)?.i18n);

      // [#22288] `serve`'s rule for the tokens, as well as its lookup: the
      // top-level `requires`, otherwise each package body's. A multi-package
      // config carries `requires` only in the declaring package's body, so a
      // top-level read left a plugin's hard dependency on that provider
      // unordered and the plan exited 1.
      loadedRequires = stackDeclaredCapabilities(config);
      // [#22371] `serve`'s list — the config's `plugins`, and its `devPlugins`
      // under `--dev` — by `serve`'s own merge.
      const hostPlugins: unknown[] = stackBootPlugins(config, opts.serveFlags?.dev);
      loadedConfig = config;
      // [#22506] Each entry by `serve`'s rule for one (`materializeStackPlugin`,
      // `@objectstack/core`) — a string is a package specifier, a plain bundle
      // is wrapped into `AppPlugin`, an instance is itself. This loop used to
      // keep the objects and drop the rest: a string entry vanished from the
      // plan without a word, and a bundle reached the kernel with no `init`.
      const materialized = await materializeHostPlugins(hostPlugins, {
        hostRoot: path.dirname(hostConfigPath),
        lifecycle,
        skipSeedData: opts.skipSeedData ?? false,
      });
      loadedHostPlugins = materialized.map((m) => m.plugin);
      for (const { plugin, wrappedBundle } of materialized) {
        // A bundle this composition wrapped is an `AppPlugin` it constructed
        // itself, composed like the config's own below; an instance is host code.
        plugins.push(wrappedBundle ? plugin : composeForDeclarations(plugin as object, lifecycle));
      }

      // `serve` step 3, same predicate: a host config that ALSO carries
      // top-level metadata needs the wrap, or its `objects` never reach the
      // registry and this composition would report a set smaller than the one
      // the deployment serves.
      // [#15006] `stackDeclaresMetadata` — the SAME seam `serve.ts` step 3 now
      // calls, which is what the comment above already asserted about these two
      // copies. B4 is this command's OWN second `loadConfig`, not behind B2, so
      // it had to be reached separately.
      const configHasMetadata = stackDeclaresMetadata(config);
      const appAlready = hasArtifactApp || hostPlugins.some(isAppPluginLike);
      if (configHasMetadata && !appAlready) {
        const { AppPlugin } = await import('@objectstack/runtime');
        // #21054 — the config's `onEnable` is the app's imperative code, and
        // this is the one door it reaches a declaration boot through: the
        // executor withholds it (the AppPlugin owns which object carries the
        // hook, so it is told rather than handed a stripped copy).
        const app = new AppPlugin(config, undefined, {
          skipSeedData: opts.skipSeedData ?? false,
          skipOnEnable: true,
        });
        lifecycle.trackApp(app);
        plugins.push(app);
      }

      hostConfigLoaded = true;
      // The mechanism, not the outcome: whether "a plan writes nothing" HELD
      // is only known once the boot is over, so that sentence belongs to the
      // guard's disarm() note — which drops it if a raw execute() went
      // through (#14053 review, R1) — and must not be pre-claimed here.
      const devPluginCount = hostPlugins.length - stackBootPlugins(config, false).length;
      notes.push(
        `Composed the host stack from ${path.relative(cwd, hostConfigPath) || hostConfigPath}: `
        + `${hostPlugins.length} plugin(s)`
        + `${devPluginCount > 0 ? ` (${devPluginCount} of them its devPlugins, as under --dev)` : ''}, `
        + 'registered for their declarations only '
        + '(init runs, start does not), with the contract\'s row writes refused at the '
        + 'driver for the whole boot.',
      );
    } catch (error: any) {
      // Loud, and on stderr in both modes (`--json` reserves stdout, and the
      // reservation is already installed by the time this runs).
      //
      // ⚠️ This warning is no longer the WHOLE of the response. It used to be —
      // the reasoning was that a config which cannot load (a missing env var is
      // the common one) used to be irrelevant to this command, so failing the
      // run would regress a command that works today. Maintainer ruling
      // 2026-08-29 (#12953), verbatim 「同意」, overrode that: a green exit over
      // an UNMEASURED partial metadata set is the false-green a migration tool
      // must never emit, and the population it "regresses" was computing
      // defective plans all along. The commands now exit non-zero on this path
      // — see {@link describeUnloadableHostConfig}.
      //
      // The warning text and `hostConfigLoaded` stay exactly as they were: the
      // ruling pinned both, because consumers (objectstack-ai/cloud#1705) read
      // the discriminator and a count alone cannot replace it.
      const message = error?.message ?? String(error);
      const line =
        `Host config ${hostConfigPath} could not be loaded: ${message}. `
        + 'The plan below covers ONLY the objects the data stack registered — it does NOT '
        + "cover this deployment's own objects, so an empty plan here is UNMEASURED, not "
        + '"in sync". Fix the config (or its environment) and re-run.';
      console.warn(`[migrate] ⚠ ${line}`);
      notes.push(line);
      hostConfigError = message;
      servedBoot = { mirrored: false, reason: 'config-unloadable' };
    }
  }

  // `serve` 5c. Platform infrastructure every served kernel gets — the
  // `sys_migration` ledger, `sys_secret`, the platform metadata tables — so it
  // belongs in any plan that claims to describe a served deployment. Composed
  // fully (not declaration-only): the sibling DATA subcommands already boot it
  // this way, and it is this repo's own plugin rather than host code.
  if (!hasPlatformObjects([...opts.basePlugins, ...plugins])) {
    const { PlatformObjectsPlugin } = await import('@objectstack/platform-objects/plugin');
    plugins.push(new PlatformObjectsPlugin());
    notes.push('Composed PlatformObjectsPlugin (the platform floor `os serve` composes unconditionally).');
  }

  // Where `serve` registers the installed plugins: after the auth family, the
  // floor and the config's plugins, and before the providers.
  let installedAt = plugins.length;

  // [#22506] `os migrate plan` / `apply`: the platform `os serve` composes
  // around this stack — the auth family behind its auth gate, and the provider
  // of every capability its resolver mounts — through the shared rules. See
  // {@link composeServedPlatform}. Not on an unloadable config: there is no
  // stack to read, and that path is refused on its own terms (#12953).
  if (opts.servedPlatform) {
    if (!(hostConfigPath && !hostConfigLoaded)) {
      const served = await composeServedPlatform({
        config: loadedConfig ?? {},
        hostPlugins: loadedHostPlugins,
        basePlugins: opts.basePlugins,
        composed: [...opts.basePlugins, ...plugins],
        artifactRequires: opts.servedPlatform.artifactRequires,
        ...(opts.servedPlatform.artifactStack !== undefined
          ? { artifactStack: opts.servedPlatform.artifactStack }
          : {}),
        leaveOutAutoInjectedAi: opts.servedPlatform.leaveOutAutoInjectedAi === true,
        packageRoot: hostConfigPath ? path.dirname(hostConfigPath) : cwd,
        ...(opts.serveFlags ? { serveFlags: opts.serveFlags } : {}),
      });
      // The auth family where `serve` registers it — ahead of the host plugins,
      // so a config's own instance of the same name supersedes it here as
      // there (the slot #22371's security plugin takes, below).
      plugins.splice(1, 0, ...served.authFamily);
      installedAt = plugins.length;
      plugins.push(...served.plugins);
      notes.push(...served.notes);
      notComposed.push(...served.notComposed);
      signInSkipped = served.signInSkipped;
      // [#22580] The stack this boot read, and what `serve` mounts around it:
      // the set the boot-parity pin holds equal to `serve`'s.
      if (hostConfigPath || hasArtifactApp) servedBoot = { mirrored: true };
    }
  // #21732 — `serve` step 5, narrowed to what this boot cannot start without:
  // a provider the config's `requires` supplies, that a composed plugin
  // hard-depends on. Only when the config LOADED — an unloadable config has
  // no `requires` to read, and that path is refused on its own terms.
  } else if (hostConfigLoaded && hostConfigPath) {
    const resolved = await resolveRequiredProviders({
      requires: loadedRequires,
      composed: [...opts.basePlugins, ...plugins],
      packageRoot: path.dirname(hostConfigPath),
    });
    plugins.push(...resolved.plugins);
    notes.push(...resolved.notes);
  }

  if (installed && anyInstalled) {
    const { loaded, refused } = installedPluginsBeside(
      installed.load,
      [...opts.basePlugins, ...plugins.slice(0, installedAt)],
      'a plugin this boot already composed',
    );
    plugins.splice(installedAt, 0, ...await Promise.all(loaded.map((plugin) =>
      installed.wrapped.has(plugin) ? plugin : composeInstalledForDeclarations(plugin, lifecycle))));
    notComposed.push(...refused.map(describeRefusedInstalledPlugin), ...installed.leftOut);
    notes.push(`Composed ${loaded.length} plugin(s) installed by \`os plugin install\`, for their declarations only.`);
  }

  // [#22371] The security plugin `serve` pairs with AuthPlugin, behind the
  // same gate — composed ahead of the host plugins, where `serve` registers it,
  // so a config's own instance of the same name supersedes it here as there.
  let securityPlugin: SchemaMigrationComposition['securityPlugin'];
  if (opts.authGatedSecurity) {
    if (hostConfigPath && !hostConfigLoaded) {
      securityPlugin = { composed: false, reason: 'config-unloadable' };
    } else {
      const gated = await composeAuthGatedSecurity({
        config: loadedConfig,
        hostPlugins: loadedHostPlugins,
        basePlugins: opts.basePlugins,
        artifactRequires: opts.authGatedSecurity.artifactRequires,
        ...(opts.serveFlags ? { serveFlags: opts.serveFlags } : {}),
        lifecycle,
      });
      securityPlugin = gated.status;
      signInSkipped = gated.signInSkipped;
      if (gated.plugin) plugins.splice(1, 0, gated.plugin);
      notes.push(gated.note);
    }
  }

  // `serve` mounts the sign-in plugin around this stack, or would with the
  // auth secret this environment lacks: a host plugin that depends on it by
  // name is ordered here as there. Where `serve` would mount none for any other
  // reason, it refuses such a plugin itself, and the kernel says so here too.
  if (signInSkipped !== undefined) {
    lifecycle.signIn.runs = stackSuppliesAuthPlugin([...opts.basePlugins, ...plugins]);
    if (signInSkipped === null || signInSkipped === 'no-secret') {
      const note = meetSignInDependency(plugins, opts.basePlugins);
      if (note !== null) notes.push(note);
    }
  }

  // [#44895] Last, so the ledger is read over everything composed above.
  // [#44990] Not on an unloadable config: the door it wires is unknown, and that
  // path is refused on its own terms.
  const installedPackages = opts.installedPackages && !(hostConfigPath && !hostConfigLoaded)
    ? await createInstalledPackagesProbe([...opts.basePlugins, ...plugins], {
        connectDatasources: opts.connectInstalledDatasources === true,
      })
    : undefined;
  if (installedPackages?.plugin) plugins.push(installedPackages.plugin);

  return {
    plugins, hostConfigPath, hostConfigLoaded, hostConfigError, servedBoot,
    notes, coverage: null, writeGuard, lifecycle,
    ...(notComposed.length > 0 ? { notComposed } : {}),
    ...(securityPlugin ? { securityPlugin } : {}),
    ...(installedPackages ? { installedPackages } : {}),
    ...(installed ? { installedPlugins: installed.reading } : {}),
  };
}

/**
 * The plugins `os plugin install` installed, as `os serve`'s loader reads them
 * (`loadHostInstalledPlugins`), with a line for each one that is disabled or
 * waits for its uninstall (`leftOut`). A plain bundle is wrapped as
 * {@link materializeHostPlugins} wraps one, and named in `wrapped`: it is an
 * `AppPlugin` of this composition, not host code.
 */
async function readInstalledPlugins(lifecycle: DeclarationBootLifecycle, skipSeedData: boolean) {
  const { loadHostInstalledPlugins } = await import('./installed-plugins-boot.js');
  const wrapped = new Set<unknown>();
  const load = await loadHostInstalledPlugins({
    leaveUninstallsPending: true,
    wrapBundle: async (bundle) => {
      const { AppPlugin } = await import('@objectstack/runtime');
      const app = new AppPlugin(bundle, undefined, { skipSeedData, skipOnEnable: true });
      lifecycle.trackApp(app);
      wrapped.add(app);
      return app;
    },
  });
  const { uninstallPending, ...reading } = await readInstallationRecords();
  return {
    load: load ?? { loaded: [], refused: [] },
    wrapped,
    reading,
    leftOut: [
      ...(load?.disabled ?? []).map((record) => describeInstalledPluginLeftOut(record, 'disabled')),
      ...uninstallPending.map((record) => describeInstalledPluginLeftOut(record, 'uninstall-pending')),
    ],
  };
}

/**
 * {@link composeForDeclarations} for an installed plugin. The verdict that
 * verified its artifact is recorded for the wrapper too: the kernel reads it by
 * object identity, and refuses a plugin whose signature nothing verified.
 */
async function composeInstalledForDeclarations(plugin: object, lifecycle: DeclarationBootLifecycle): Promise<object> {
  const { pluginArtifactVerdict, recordPluginArtifactVerdict } = await import('@objectstack/core');
  const composed = composeForDeclarations(plugin, lifecycle);
  const verdict = pluginArtifactVerdict(plugin);
  if (verdict) recordPluginArtifactVerdict(composed, verdict);
  return composed;
}

/** One `plugins` entry as {@link materializeHostPlugins} resolved it. */
interface MaterializedHostPlugin {
  /** The plugin the entry stands for. */
  plugin: unknown;
  /** The entry was a plain bundle, and this composition wrapped it into an `AppPlugin`. */
  wrappedBundle: boolean;
}

/**
 * [#22506] The host config's `plugins` entries, each resolved by `os serve`'s
 * rule for an entry: `materializeStackPlugin` (`@objectstack/core`), the one
 * rule `serve` and `@objectstack/verify`'s `bootStack` mount the same array by.
 *
 * Only the LOADING is this boot's own, as it is each boot's:
 *
 *  - a string is a package specifier, loaded host-anchored through
 *    `Serve.importConfigPlugin`, the loader `serve`'s own boot loop calls (its
 *    relative-path refusal and its failure wrapper come with it). The command
 *    module is imported only when an entry IS a string, so a config of
 *    instances never loads it;
 *  - a plain bundle is wrapped into `AppPlugin` with the declaration boot's two
 *    answers for the config's own `AppPlugin`: the boot's seed setting, and no
 *    `onEnable` (#21054, recorded on `lifecycle`).
 *
 * An absent entry (`undefined`, `null`, `false` — a conditional spread's hole)
 * is skipped, as before. Anything else that cannot be loaded, or that does not
 * resolve to a plugin object, THROWS. `serve` logs such an entry and boots on; a
 * plan that did the same would be missing that plugin's objects and still read
 * as coverage. The throw lands in the caller's unloadable-config path, so the
 * plan prints what it could and then exits non-zero (#12953), and `apply`
 * refuses before any DDL (#13118).
 */
async function materializeHostPlugins(
  entries: readonly unknown[],
  opts: { hostRoot: string; lifecycle: DeclarationBootLifecycle; skipSeedData: boolean },
): Promise<MaterializedHostPlugin[]> {
  const { materializeStackPlugin } = await import('@objectstack/core');
  const out: MaterializedHostPlugin[] = [];
  for (const [index, entry] of entries.entries()) {
    if (entry === undefined || entry === null || entry === false) continue;
    const at = typeof entry === 'string' ? `plugins[${index}] ('${entry}')` : `plugins[${index}]`;
    let wrapped: unknown;
    let plugin: unknown;
    try {
      plugin = await materializeStackPlugin(entry, {
        importSpecifier: async (specifier) => {
          const { default: Serve } = await import('../commands/serve.js');
          return Serve.importConfigPlugin(specifier, opts.hostRoot);
        },
        wrapBundle: async (bundle) => {
          const { AppPlugin } = await import('@objectstack/runtime');
          const app = new AppPlugin(bundle as any, undefined, {
            skipSeedData: opts.skipSeedData,
            skipOnEnable: true,
          });
          opts.lifecycle.trackApp(app);
          wrapped = app;
          return app;
        },
      });
    } catch (error: any) {
      throw new Error(`its ${at} could not be loaded (${error?.message ?? String(error)})`);
    }
    if (!plugin || typeof plugin !== 'object') {
      throw new Error(
        `its ${at} resolves to ${plugin === null ? 'null' : typeof plugin}, not a plugin instance — `
        + '`os serve` cannot register it either',
      );
    }
    out.push({ plugin, wrappedBundle: plugin === wrapped });
  }
  return out;
}

/**
 * [#47541] Does the host config load, asked before a boot that creates files?
 *
 * {@link buildSchemaMigrationPlugins} finds out inside the boot, where a SQLite
 * file that was missing exists already. This takes the steps that can fail there,
 * without its warning: the boot that follows says it. The boot's own answer is
 * the one that counts, so a caller reads {@link describeUnloadableHostConfig}
 * afterwards all the same. `true` where the project has no config.
 */
export async function hostConfigLoads(cwd: string = process.cwd()): Promise<boolean> {
  const hostConfigPath = findHostConfig(cwd);
  if (hostConfigPath === null) return true;
  try {
    const { loadConfig } = await import('./config.js');
    const { config } = await loadConfig(hostConfigPath);
    await materializeHostPlugins(stackBootPlugins(config, false), {
      hostRoot: path.dirname(hostConfigPath), lifecycle: createDeclarationBootLifecycle(), skipSeedData: true,
    });
    if (stackDeclaresMetadata(config)) {
      const { AppPlugin } = await import('@objectstack/runtime');
      new AppPlugin(config, undefined, { skipSeedData: true, skipOnEnable: true });
    }
    return true;
  } catch {
    return false;
  }
}

/**
 * [#22506] What `os serve` composes AROUND a stack, for `os migrate plan` and
 * `os migrate apply` — read through the rules `serve` itself reads, and each
 * piece composed for its declarations only.
 *
 * ## The defect
 *
 * A migration only examines the objects its boot REGISTERS, and this
 * composition stopped at the stack: the host config's plugins, its metadata,
 * the platform floor and — since #21732 — a provider only when a composed
 * plugin hard-depended on it. Everything `serve` adds around a stack was
 * missing. Measured on #22506 with an app declaring `requires: ['auth']` over a
 * database a real `os serve` boot had created: the boot created 68 tables, the
 * plan examined 9, and `sys_account` read as an undeclared platform table — so
 * the retired `sys_account.issuer` column was never a destructive drop, while
 * the boot's own drift line and `os migrate account-issuer` kept prescribing
 * `os migrate apply --allow-destructive`. A loop with no exit, and the third
 * time this family surfaced (#12938, #21732), each fix having grown one list.
 *
 * ## What is composed, and whose rule each piece is
 *
 *  - **The auth family behind `serve`'s auth gate** (`serve` 5d):
 *    `resolvePlatformAuthComposition` (`@objectstack/core`), fed the tiers
 *    `resolveStackTiers` derives and the secret `resolveAuthSecret` resolves,
 *    exactly as `serve` and `os migrate security-catalog-overlays` feed it.
 *    Behind the gate `serve` mounts `AuthPlugin` with the security and audit
 *    plugins beside it. `AuthPlugin`'s objects are composed through its
 *    declaration twin, `createIdentityObjectsPlugin()` (`@objectstack/plugin-auth`):
 *    the same manifest under the same package id, and no authentication — this
 *    boot never signs anyone in, so it needs no secret value and constructs no
 *    auth manager. Registered where `serve` registers the family, ahead of the
 *    host plugins, so a config's own instance of the same name supersedes it.
 *  - **The capability providers** (`serve` 5): the stack's `requires`, read by
 *    `serve`'s rule (a host config's own; otherwise the compiled artifact's when
 *    it declares any; otherwise the config's), expanded by the rule `serve`
 *    and `@objectstack/verify`'s `bootStack` read — `resolveServedCapabilities`
 *    (`@objectstack/core`, #22301): `email` for a declared `auth`, the
 *    always-on slate every served boot mounts (`PLATFORM_ALWAYS_ON_CAPABILITIES`,
 *    `@objectstack/spec`), `job` / `queue` ahead of what schedules background
 *    work — looked up in `CAPABILITY_PROVIDERS` and skipped when already held,
 *    by `providesCapability`'s exact identity match (`@objectstack/core`). The
 *    slate is `serve`'s with no `--preset`: these commands take no preset, as
 *    they take no `--dev`; and no host default (MCP, pinyin search), as
 *    `bootStack` passes none, but for what the installed apps require
 *    (`readInstalledAppNeeds`, #48202). Each provider is still constructed for its
 *    declarations only (below), never from the deployment's configuration.
 *  - **The REST API plugin**, which `serve` composes on every boot and whose
 *    `init()` declares `sys_import_job` (#22202).
 *
 * ## How each provider runs: its `init()`, nothing else
 *
 * {@link composeProviderForDeclarations}: `start()` suppressed and NO lifecycle
 * hook registered — the measured reason is on that function. A token with a
 * {@link DECLARATION_PROVIDER_POSTURES} row keeps the posture measured for it
 * (`automation`: the engine up, nothing armed, #21732).
 *
 * ## What this does NOT compose, stated
 *
 * `serve`'s flags (`--preset minimal` mounts no slate; `--dev` adds the
 * config's `devPlugins`); its tier-gated AI and i18n services and the rest of
 * its boot that is no shared rule. The AI service is the one it REFUSES
 * instead: a config `serve` would auto-inject it for, mounting none itself,
 * is refused with the remedy (mount it explicitly), read through `serve`'s own
 * predicate (`resolveAiServiceLoad`, #31411). (The `telemetry` sibling datasource a
 * development boot provisions, ADR-0057 §3.6, is not a composition: the boot
 * itself provisions it, `bootSchemaStack`, #22579.) The parity pin
 * (`commands/migrate/plan.boot-parity.integration.test.ts`) holds the object
 * set a plan examines equal to the one a real `os serve` boot registers, per
 * example app shape — so whatever this list misses fails one test instead of
 * being found on an upgrade.
 */
async function composeServedPlatform(input: {
  config: unknown;
  /** The host config's plugins, materialized — what the auth gate reads beside the base stack's. */
  hostPlugins: readonly unknown[];
  basePlugins: readonly unknown[];
  /** Everything composed so far — what a provider counts as already held against. */
  composed: readonly unknown[];
  artifactRequires?: readonly string[];
  /** The standalone stack's result, which `serve` lays over a non-host config before it reads the items. */
  artifactStack?: object;
  /** List the AI plugin this boot does not compose in `notComposed`, instead of refusing the config. */
  leaveOutAutoInjectedAi: boolean;
  packageRoot: string;
  /**
   * `serve`'s flags as the command was given them: `--dev` is a development
   * boot for the auth secret's fallback, exactly as {@link composeAuthGatedSecurity}
   * reads it — so `--dev` composes the auth family (and with it the audit
   * plugin's `sys_audit_log`) where `os dev` does, without `NODE_ENV`.
   */
  serveFlags?: { readonly dev?: boolean; readonly preset?: string };
}): Promise<{
  authFamily: unknown[];
  plugins: unknown[];
  notes: string[];
  notComposed: string[];
  signInSkipped: PlatformAuthSkipReason | null;
}> {
  const { CAPABILITY_PROVIDERS, providesCapability, resolveServedCapabilities, stackItemCapabilities } = await import('@objectstack/core');
  const config = input.config ?? {};
  // `serve`'s `requires` — the rule {@link composeAuthGatedSecurity} states.
  const requires = !isHostConfig(config) && Array.isArray(input.artifactRequires)
    ? input.artifactRequires.filter((t): t is string => typeof t === 'string')
    : stackDeclaredCapabilities(config);
  const notes: string[] = [];
  const notComposed: string[] = [];

  const declaredTiers = resolveStackCollection(config, 'tiers').filter((t): t is string => typeof t === 'string');

  // ── `serve` 4 — the AI plugin it auto-injects, refused here ──────────────
  // [#31411, ruled B] `serve` mounts `@objectstack/service-ai` for a config
  // that asks for it (`requires: ['ai']`, or the app's package.json) and mounts
  // none itself. This boot composes no AI plugin, so on that config it would
  // plan without the `ai_*` tables `serve` declares: refused instead, naming
  // the remedy. Read through `serve`'s own predicate, never a copy of it. Only
  // a declared `ai` / `ai-studio` token opens the `ai` tier, so the declared
  // `requires` answer the tier as `serve`'s full token list does.
  const aiLoad = resolveAiServiceLoad({
    declaredRequires: new Set(requires),
    aiTierEnabled: resolveStackTiers({
      declaredTiers,
      requires,
      ...(input.serveFlags?.preset !== undefined ? { preset: input.serveFlags.preset } : {}),
    }).has('ai'),
    hostDeclaresDependency: (pkg) => isDeclaredByHost(pkg, input.packageRoot),
  });
  if (aiLoad !== 'off' && !mountsAiServicePlugin([...input.basePlugins, ...input.hostPlugins, ...input.composed])) {
    if (!input.leaveOutAutoInjectedAi) throw new Error(describeAiAutoInjectRefusal(aiLoad));
    notComposed.push('The AI plugin, which `os serve` adds for this config: mount it in `plugins` to have it composed here.');
  }

  // ── `serve` 5d — the auth family, behind its auth gate ──────────────────
  const authFamily: unknown[] = [];
  const decision = resolvePlatformAuthComposition({
    plugins: [...input.basePlugins, ...input.hostPlugins],
    tiers: resolveStackTiers({ declaredTiers, requires }),
    secret: resolveAuthSecret({ isDev: isDevelopmentBoot(input.serveFlags?.dev) }),
  });
  if (decision.composes) {
    const { createIdentityObjectsPlugin } = await import('@objectstack/plugin-auth');
    const { SecurityPlugin, appSecurityPluginOptions } = await import('@objectstack/plugin-security');
    const { AuditPlugin } = await import('@objectstack/plugin-audit');
    authFamily.push(
      composeProviderForDeclarations(createIdentityObjectsPlugin()),
      composeProviderForDeclarations(new SecurityPlugin(appSecurityPluginOptions(config as any))),
      // [ADR-0154 D3] A declaration boot is not a server: no sealer.
      composeProviderForDeclarations(new AuditPlugin({ armSealer: false })),
    );
  }
  notes.push(describeAuthFamilyComposition(decision.composes ? { composed: true } : { composed: false, reason: decision.reason }));

  // ── every boot — the REST API plugin (`sys_import_job`) ─────────────────
  const plugins: unknown[] = [];
  const all = (): unknown[] => [...input.composed, ...authFamily, ...plugins];
  const composedNames: string[] = [];
  if (!all().some((p) => pluginName(p) === 'com.objectstack.rest.api')) {
    const { createRestApiPlugin } = await import('@objectstack/rest');
    plugins.push(composeProviderForDeclarations(createRestApiPlugin({}) as object));
    composedNames.push('the REST API plugin');
  }

  // [#48202] What the installed apps require, asked before the store below is
  // composed, as `serve` asks: that one is not a store of the host's own, which
  // alone keeps the switched-off apps to itself.
  const neededByApps = await readInstalledAppNeeds(all());

  // ── `serve` 5 (marketplace) — the install-local door ────────────────────
  // [#40004] `serve` mounts `MarketplaceInstallLocalPlugin` on both arms of its
  // marketplace wiring, the air-gapped `OS_CLOUD_URL=off` one included, and its
  // `init()` declares `sys_unmanaged_copy` (the door's record of the copies it
  // makes). Read through `serve`'s own rule ({@link installLocalDoorFor}),
  // never a copy of it: a host that wires its own door keeps it, and a runtime
  // host kernel mounts none. Only this door: the cloud arm's other mounts are
  // not composed here.
  const installDoor = await installLocalDoorFor(all());
  if (installDoor !== null) {
    plugins.push(composeProviderForDeclarations(installDoor));
    composedNames.push('MarketplaceInstallLocalPlugin');
  }
  // [#48201] And the package-state store beside it, which declares
  // `sys_package_record` where a host's own door does not.
  const packageState = await sharedPackageStateFor(all());
  if (packageState !== null) {
    plugins.push(composeProviderForDeclarations(packageState));
    composedNames.push('SharedPackageStatePlugin');
  }

  // ── `serve` 5 — the capability providers: `requires` + the always-on slate ──
  const construct = async (token: string, pkg: string, exportName: string): Promise<unknown> => {
    const mod = (await import(/* webpackIgnore: true */ pkg)) as Record<string, unknown>;
    const Ctor = mod[exportName] as (new (arg?: unknown) => unknown) | undefined;
    if (typeof Ctor !== 'function') {
      throw new Error(`Capability "${token}": ${pkg} did not export ${exportName}`);
    }
    const posture = DECLARATION_PROVIDER_POSTURES[token];
    if (posture && exportName === CAPABILITY_PROVIDERS[token]?.export) {
      return new Ctor(posture({ packageRoot: input.packageRoot }));
    }
    return composeProviderForDeclarations(new Ctor() as object);
  };
  // [ADR-0161 K8 item 12] The tokens the stack's items mount (a shipped
  // `knowledge_source` mounts `knowledge`), read off the same config `serve`
  // reads them from (`stackItemCapabilities`), so both boots compose one set.
  // That config is `serve`'s merge: on the standalone path the stack's result
  // laid over the authored config (`mergeBootConfig`), the rule `requires`
  // follows above — so an artifact-only stack, whose loaded config is empty,
  // mounts what its shipped items mount here as it does when served.
  const servedConfig = !isHostConfig(config) && input.artifactStack !== undefined
    ? mergeBootConfig(config as object, input.artifactStack)
    : config;
  // [#48202] And what the installed apps require, as `serve` adds it: without
  // it their services' tables would be missing here. One whose package cannot be
  // loaded stops this run as little as it stops a start.
  const served = resolveServedCapabilities(requires, { itemTokens: stackItemCapabilities(servedConfig), hostDefaults: [...neededByApps.keys()] });
  for (const token of served.tokens) {
    const spec = CAPABILITY_PROVIDERS[token];
    // A tier token (`auth`, `ui`, `i18n`, `ai`) or one no open package
    // provides mounts nothing in `serve`'s resolver either.
    if (!spec) continue;
    try {
      for (const provider of [spec, ...(spec.extras ?? [])]) {
        if (providesCapability(all(), provider.identities)) {
          if (provider === spec) break;
          continue;
        }
        plugins.push(await construct(token, provider.pkg, provider.export));
        composedNames.push(provider.export);
      }
    } catch (error) {
      const need = served.declared.has(token) ? undefined : neededByApps.get(token);
      if (!need) throw error;
      need.notLoaded(error);
    }
  }
  if (composedNames.length > 0) {
    notes.push(
      `Composed what \`os serve\` mounts around this stack (with no --preset) — ${composedNames.join(', ')} — `
      + 'for their declarations only: init runs; start and every lifecycle hook do not.',
    );
  }
  return { authFamily, plugins, notes, notComposed, signInSkipped: decision.composes ? null : decision.reason };
}

/**
 * [#22506] What the auth gate answered for `os migrate plan` / `apply`, as an
 * operator reads it — and, when the family was not composed for want of a
 * secret, the command that does compose it.
 */
export function describeAuthFamilyComposition(
  status: { readonly composed: true } | { readonly composed: false; readonly reason: PlatformAuthSkipReason },
): string {
  if (status.composed) {
    return 'Composed the auth family `os serve` composes behind its auth gate (an auth secret resolves) — '
      + 'plugin-auth\'s identity objects (sys_user, sys_account, …), the security plugin and the audit plugin — '
      + 'for their declarations only.';
  }
  if (status.reason === 'stack-supplies-auth') {
    return 'Did not compose the platform auth family: the stack mounts its own AuthPlugin, composed with its plugins above.';
  }
  if (status.reason === 'no-secret') {
    // [#22581] `os migrate` reads the project's `.env*` files as `os serve`
    // does, so "none is set here" covers both homes of the secret.
    return 'Did not compose the auth family: `os serve` composes none without an auth secret, and none is set here '
      + '(no OS_AUTH_SECRET in this process\'s environment or the project\'s .env files, and not a development '
      + 'boot) — so plugin-auth\'s tables (sys_user, sys_account, …) are NOT in this plan. If the deployment '
      + 'serves with an OS_AUTH_SECRET, re-run with it exported or in the project\'s .env file.';
  }
  const why: Record<Exclude<PlatformAuthSkipReason, 'stack-supplies-auth' | 'no-secret'>, string> = {
    'auth-tier-off': 'the `auth` tier is off: the declared `tiers`, else the default preset\'s, carry none, and no '
      + '`requires` token opens it',
    'host-kernel': 'a host kernel, whose auth is per project',
  };
  return `Did not compose the auth family: \`os serve\` composes none here (${why[status.reason]}).`;
}

/**
 * [#22371] The security plugin `os serve` composes for this deployment, for its
 * declarations only — or why it composes none.
 *
 * `serve` composes it in its auth step, paired with `AuthPlugin`, behind the
 * gate `resolvePlatformAuthComposition` (`@objectstack/core`) states: the stack
 * mounts no `AuthPlugin` of its own, the `auth` tier is on, the composition is
 * not a host kernel, and an auth secret resolves. Its `init()` declares the
 * platform's shipped permission sets on its own manifest, so behind the gate
 * they are package-held names, and the cold boot's catalog check refuses an
 * environment row over one of them; outside it they are not. Measured on
 * #22371: one database and config were refused on 3 names with
 * `OS_AUTH_SECRET` set and on 2 without it. So the gate is read from what
 * `serve` reads, in `serve`'s own spelling:
 *
 *  - the plugins: the host config's and the standalone stack's (`serve`'s
 *    `plugins` is one or the other — a host config's own, or the stack merged
 *    over an app config — and the gate asks only for two names among them);
 *  - the plugins under `--dev`: the config's `devPlugins` too, merged by
 *    `serve`'s own rule (`stackBootPlugins`) before they reach this gate;
 *  - the tiers: the config's declared `tiers` (no boot carries an artifact's),
 *    and the `requires` `serve` reads — a host config's own; otherwise the
 *    compiled artifact's when it declares any, which `serve`'s merge lays over
 *    the config's, else the config's — over the `--preset` the caller passed
 *    (`resolveStackTiers`, `serve`'s own precedence; the default preset when
 *    none). Of `serve`'s `requires` additions (`email`, `mcp`, the always-on
 *    slate, `queue` / `job`) none maps to the `auth` tier, so the gate's
 *    answer does not move with them;
 *  - the secret and the development fallback: `isDevelopmentBoot`, `serve`'s
 *    `isDev` — `--dev`, or `NODE_ENV=development`.
 *
 * `AuthPlugin` itself is not composed: it holds no catalog name, and its
 * `init()` is not this boot's to run. The security plugin is wrapped by
 * {@link composeForDeclarations}, like a host plugin: its `start()` seeds the
 * shipped sets into `sys_permission_set`, which this boot must not do.
 */
async function composeAuthGatedSecurity(input: {
  config: unknown;
  hostPlugins: readonly unknown[];
  basePlugins: readonly unknown[];
  artifactRequires?: readonly string[];
  serveFlags?: { readonly dev?: boolean; readonly preset?: string };
  lifecycle: DeclarationBootLifecycle;
}): Promise<{
  plugin?: unknown;
  status: NonNullable<SchemaMigrationComposition['securityPlugin']>;
  note: string;
  signInSkipped: PlatformAuthSkipReason | null;
}> {
  const config = input.config ?? {};
  const requires = !isHostConfig(config) && Array.isArray(input.artifactRequires)
    ? input.artifactRequires.filter((t): t is string => typeof t === 'string')
    : stackDeclaredCapabilities(config);
  const declaredTiers = resolveStackCollection(config, 'tiers').filter((t): t is string => typeof t === 'string');
  const decision = resolvePlatformAuthComposition({
    plugins: [...input.basePlugins, ...input.hostPlugins],
    tiers: resolveStackTiers({
      declaredTiers,
      requires,
      ...(input.serveFlags?.preset !== undefined ? { preset: input.serveFlags.preset } : {}),
    }),
    secret: resolveAuthSecret({ isDev: isDevelopmentBoot(input.serveFlags?.dev) }),
  });
  if (!decision.composes) {
    const status = { composed: false, reason: decision.reason } as const;
    return { status, note: describeSecurityPluginComposition(status), signInSkipped: decision.reason };
  }
  const { SecurityPlugin, appSecurityPluginOptions } = await import('@objectstack/plugin-security');
  const status = { composed: true } as const;
  return {
    plugin: composeForDeclarations(new SecurityPlugin(appSecurityPluginOptions(config)), input.lifecycle),
    status,
    note: describeSecurityPluginComposition(status),
    signInSkipped: null,
  };
}

/**
 * [#22371] What {@link SchemaMigrationComposition.securityPlugin} says, as an
 * operator reads it — the line the composition notes carry, exported so the
 * command that asked for it can print the same sentence.
 */
export function describeSecurityPluginComposition(
  status: NonNullable<SchemaMigrationComposition['securityPlugin']>,
): string {
  if (status.composed) {
    return 'Composed the security plugin as `os serve` composes it behind its auth gate (an auth secret '
      + 'resolves), for its declarations only: its shipped permission sets are package-held names on this '
      + 'deployment\'s boot.';
  }
  const why: Record<PlatformAuthSkipReason | 'config-unloadable', string> = {
    'stack-supplies-auth': 'the stack mounts its own AuthPlugin',
    'auth-tier-off': 'the `auth` tier is off: the declared `tiers`, else the preset\'s, carry none, and no '
      + '`requires` token opens it',
    'host-kernel': 'a host kernel, whose auth is per project',
    'no-secret': 'no OS_AUTH_SECRET, and not a development boot: no --dev, and NODE_ENV is not development',
    'config-unloadable': 'the host config could not be loaded, so the gate had nothing to read',
  };
  return `Did not compose the security plugin: \`os serve\` composes none here (${why[status.reason]}), so its `
    + 'shipped permission sets are not package-held names on this deployment\'s boot.';
}

/**
 * The one composition shape `os migrate plan` / `apply` must REFUSE (#12953),
 * rendered as the operator-facing error — or `null` when this run is not it.
 *
 * ## Which shape, and why only this one
 *
 * A host config that EXISTS and could not be loaded. The object set the command
 * then diffs is the data stack plus the platform floor: nine tables, none of
 * them this deployment's, and `0` drift over them prints as "in sync". The
 * maintainer ruled that green exit out on 2026-08-29 (verbatim 「同意」) —
 * a green exit over an UNMEASURED partial metadata set is the false-green a
 * migration tool must never emit, and the population this "regresses" was
 * computing defective plans all along.
 *
 * The scope was pinned in the same ruling, in three directions, and the
 * predicate below is written to hold all three:
 *
 *   • config present + unloadable → non-zero (this function answers non-`null`);
 *   • config ABSENT (`hostConfigPath === null`) → today's behaviour, unchanged.
 *     `hostConfigLoaded` is `false` on that path too — which is exactly why the
 *     test is on `hostConfigPath`, not on `hostConfigLoaded` alone;
 *   • config present + loadable → today's behaviour, unchanged.
 *
 * ⛔ Not a general "the composition is partial" refusal. A plan that composed
 * fine but could not EXAMINE everything it declared is #13028's `coverage`
 * block, it stays exit 0, and widening this predicate to cover it would turn a
 * population the ruling deliberately left alone red.
 *
 * The message names the three things the ruling requires of it: the config
 * file, the underlying failure, and the remedy.
 *
 * ## The mutation half (#13118), and why it is a caller's claim
 *
 * #12953 ruled the exit STATUS and said nothing about the mutation, so `apply`
 * shipped writing its DDL over the reduced object set and THEN exiting
 * non-zero — the same run saying "this result is UNMEASURED" and "…and I
 * changed your schema on that basis". Maintainer ruling 2026-08-29, verbatim
 * 「同意」, option 2: `os migrate apply` refuses on this path **without touching
 * the database**, and the refusal must say so explicitly, so an operator
 * reading it does not have to guess.
 *
 * That extra sentence is opt-in ({@link UnloadableHostConfigRefusalOptions})
 * rather than automatic. It is a claim about what a particular run did, and the
 * only site that can honestly make it is one that returned before its own
 * mutating work.
 */
export interface UnloadableHostConfigRefusalOptions {
  /**
   * Say, in the refusal itself, that this run performed **no DDL** (#13118).
   *
   * ⛔ Not a default, and deliberately not deduced from the command name. The
   * sentence is a claim about what THIS run did to the operator's database,
   * and only a call site that has actually returned before its mutating work
   * can make it. `os migrate apply` passes `true` because #13118 moved its
   * refusal above `flushSchemaDdl()` / `applyMigrationEntries()`; a future
   * caller that refuses AFTER writing must say nothing here and get the
   * #12953 wording unchanged, rather than inherit a false all-clear by
   * omission.
   *
   * `os migrate plan` never passes it: `plan` writes nothing on ANY path, so
   * the sentence would be noise there — and its message is pinned unchanged by
   * the ruling's "plan 行为不变".
   */
  noDdlExecuted?: boolean;
}

/**
 * The sentence #13118 requires of the MUTATING command's refusal, verbatim.
 *
 * Exported so the pin and the message have one source: an operator reading the
 * refusal "must not have to guess whether the database was touched", and a
 * test that re-spells the sentence stops holding it the day the wording moves.
 */
export const NO_DDL_EXECUTED_NOTICE =
  'NO DDL WAS EXECUTED: this run refused before touching the database, so the physical '
  + 'schema is exactly as it was before the command ran. ';

export function describeUnloadableHostConfig(
  composition: SchemaMigrationComposition,
  options: UnloadableHostConfigRefusalOptions = {},
): string | null {
  if (composition.hostConfigPath === null || composition.hostConfigLoaded) return null;
  const cause = composition.hostConfigError ?? 'the load threw without a message';
  return (
    `Host config ${composition.hostConfigPath} exists but could not be loaded: ${cause}. `
    + 'This run therefore covered ONLY the objects the data stack registered — a fraction of '
    + 'what this deployment serves — so its result is UNMEASURED, not "in sync", and it is '
    + 'reported as a FAILURE rather than as success. '
    + (options.noDdlExecuted === true ? NO_DDL_EXECUTED_NOTICE : '')
    + 'Remedy: supply the environment this config needs (the failure named above says which), '
    + 'or fix the config, then re-run.'
  );
}

/**
 * Apply {@link describeUnloadableHostConfig}'s verdict to the process.
 *
 * A shared choke point rather than two copies, for the reason `apply` already
 * states about `composeHostStack`: the plan an operator reads and the reconcile
 * they confirm must be the same judgement, so the two commands cannot be
 * allowed to drift on it.
 *
 * ⚠️ Writes to **stderr**, in both modes. `printError` writes to stdout, and
 * `--json` reserves stdout for the payload — the payload is still emitted in
 * full on this path, because the ruling kept `composition.hostConfigLoaded` as
 * the machine discriminator its consumers read.
 *
 * ⚠️ Sets `process.exitCode` rather than throwing oclif's `this.exit(1)`: the
 * report — the plan, or the JSON document — has already been written by the
 * time this runs and must survive. `migrate/plan.ts`'s `run()` wrapper reads
 * `process.exitCode` and hands it to `exitOneShotCommand`.
 *
 * @param options see {@link UnloadableHostConfigRefusalOptions} — `apply`
 *   passes `noDdlExecuted: true` (#13118); `plan` passes nothing.
 * @returns `true` when this run was the refused shape.
 */
export function refuseWhenHostConfigUnloadable(
  composition: SchemaMigrationComposition,
  options: UnloadableHostConfigRefusalOptions = {},
): boolean {
  const line = describeUnloadableHostConfig(composition, options);
  if (line === null) return false;
  console.error(`[migrate] ✗ ${line}`);
  process.exitCode = 1;
  return true;
}

/**
 * Bind the composed boot's declared objects to their drivers, WITHOUT DDL, and
 * report what the plan can therefore examine (#13028).
 *
 * ## Why this step exists at all
 *
 * What fills a SQL driver's `managedObjectFields` — the map
 * `detectManagedDrift()` diffs the physical schema against — is
 * `registerObjectMetadata()`, and the one pass that drives it for every
 * registered object lives inside `ObjectQLPlugin.start()`. A declaration-phase
 * composition suppresses `start()`; a host that brings its OWN `ObjectQLPlugin`
 * (ObjectOS Cloud's control plane does, behind a lazy wrapper) therefore
 * ends the boot with its objects declared in an engine whose driver was never
 * told about one of them.
 *
 * Measured on that control plane: 36 host plugins composed, ~80 `sys_*` tables
 * declared, **8** examined — and all eight belonged to the single service that
 * provisions its own tables from a `kernel:ready` hook rather than relying on
 * that pass. Every consumer-visible signal was green.
 *
 * ## Why running it here is safe — and why it is the framework's own pass
 *
 * Per object it calls `engine.syncObjectSchema(name)`: the SAME public
 * `IDataEngine` entry point `service-messaging` already uses to provision its
 * tables, reaching `SqlDriver.initObjects` exactly as `ObjectQLPlugin.start()`
 * would have. This boot has DDL DEFERRED, so `initObjects` registers the
 * metadata in memory, records the create-table work as PENDING and returns —
 * no `CREATE TABLE`, no `ALTER TABLE`, and since #13028 not even the
 * `ensureDatabaseExists()` probe (`sql-driver.ts` skips it while deferred, for
 * this call site). A plan still writes nothing, and it costs no round-trips.
 *
 * ⛔ It is NOT the suppressed `start()` re-armed: no host code runs here at
 * all. This is the framework driving its own registry→driver pass over the
 * declarations the host's `init()` already made.
 *
 * ## …and the step that pass begins with: the platform-global declaration
 *
 * `ObjectQLPlugin.start()` does one thing BEFORE its registry→driver pass: it
 * installs the deployment's platform-global declaration — the `org-scoping`
 * service's `platformGlobalObjects` — on the registry (ADR-0131 D7: "an object
 * a deployment declares platform-global gets no organization column on that
 * deployment (the injected-columns plan reads the declaration)"). Where that
 * `start()` is suppressed, this pass takes that step first, through the same
 * two pieces the engine uses: core's one reader
 * (`readDeploymentOrgScopingEntitlement`) and the registry's own re-plan
 * (`setDeploymentPlatformGlobalObjects`). Without it, a host that brings its
 * own engine and declares objects platform-global was planned WITH their
 * organization column: `os migrate plan` saw no drift on it, and the
 * organization-ownership ceremony's column-drops step answered `not-proposed`
 * for the `column-drop` fate D10 gives exactly those objects. Where the
 * engine's own `start()` did run, the declaration is already installed and
 * installing it again re-plans nothing (see
 * {@link installDeploymentPlatformGlobalObjects}).
 *
 * [#47834] `start()` reads `sys_metadata` into the registry next, so this pass
 * does too, through the same method of the same plugin (`readSavedChanges`,
 * `./saved-changes-reading.ts`). A host with an engine of its own was otherwise
 * planned without one field or object that people added in Studio.
 *
 * ⛔ And it must NOT run on a boot that did not defer: the same call would then
 * take the DDL path and a "plan" would create tables. The caller passes
 * `deferred` rather than this function deducing it — a capability that appears
 * because of a default nobody wrote down is invisible at every call site
 * (AGENTS.md → Route & surface ownership §2).
 *
 * @param kernel the booted kernel.
 * @param plannedDrivers the drivers whose managed sets the plan will diff — the
 *   identity comparison that turns "bound somewhere" into "bound HERE". The
 *   primary, and the `telemetry` sibling when the boot provisioned one
 *   (#22579): an object routed to the sibling is examined there, not reported
 *   as bound to a different datasource.
 * @param deferred whether this boot armed deferred DDL. `false` reports the
 *   coverage as UNMEASURED instead of syncing, unless `ddlFree` is set.
 * @param options.ddlFree [#23816] the boot SKIPPED schema sync instead
 *   (`skipSchemaSync`, for a primary whose transport cannot defer DDL): each
 *   object is bound through the driver's DDL-free `registerObjectMetadata`,
 *   the binding the engine's own skip-sync `start()` uses, so nothing can run
 *   DDL either way. A driver without that member counts as `unsupported`.
 */
export async function measureComposedCoverage(
  kernel: unknown,
  plannedDrivers: readonly unknown[],
  deferred: boolean,
  options: { ddlFree?: boolean } = {},
): Promise<{ coverage: SchemaMigrationCoverage; notes: string[] }> {
  const notes: string[] = [];
  const empty: SchemaMigrationCoverage = {
    registeredObjects: 0,
    examinedObjects: 0,
    unexaminedObjects: 0,
    reasons: { federated: 0, unbound: 0, unsupported: 0, otherDriver: 0, failed: 0 },
  };

  const ddlFree = !deferred && options.ddlFree === true;
  if (!deferred && !ddlFree) {
    notes.push(
      'This boot did not defer schema DDL, so the declared object set was NOT bound to the driver here — '
      + 'binding it would have run DDL. Coverage below is UNMEASURED, not full.',
    );
    return { coverage: empty, notes };
  }

  const getService = (kernel as { getService?: (name: string) => unknown })?.getService;
  let engine: any;
  try {
    engine = getService?.call(kernel, 'objectql');
  } catch {
    engine = undefined;
  }
  // [ADR-0131 D7] FIRST, as `ObjectQLPlugin.start()` does: the declaration is
  // the injected-columns plan's input, so it is installed before one object
  // is bound. See this function's docblock.
  notes.push(...installDeploymentPlatformGlobalObjects(kernel, engine?.registry));
  // [#47834] …then what people saved in Studio, which that suppressed `start()`
  // reads next. Without it every field they added is undeclared here, and a
  // healthy database is told to drop its column. A no-op where `start()` ran.
  await readSavedChanges(engine);
  // The STORAGE layer's objects: a disabled package's `objectExtensions`
  // folded in. The DDL-free binding below installs each one as the driver's
  // managed field set, so a served fold here would make the drift report
  // propose dropping every column a disable only hides.
  const objects: unknown = typeof engine?.registry?.getAllStorageObjects === 'function'
    ? engine.registry.getAllStorageObjects()
    : engine?.registry?.getAllObjects?.();
  if (
    !Array.isArray(objects)
    || typeof engine?.getDriverForObject !== 'function'
    || typeof engine?.syncObjectSchema !== 'function'
  ) {
    // No engine, or one whose registry cannot be read. ⛔ NOT reported as
    // "zero objects": that answer was never obtained, and the two have
    // opposite consequences (a small deployment vs. a plan that measured
    // nothing). The plan keeps whatever the driver already knew and says why
    // it could not do better.
    notes.push(
      'The composed boot exposes no readable ObjectQL registry, so the plan below covers only what '
      + 'already reached the driver by some other path. That is UNMEASURED coverage, not full coverage.',
    );
    return { coverage: empty, notes };
  }

  let examined = 0;
  let federated = 0;
  let unbound = 0;
  let unsupported = 0;
  let otherDriver = 0;
  let failed = 0;
  const failures = new Map<string, number>();

  for (const obj of objects as Array<{ name: string; external?: unknown }>) {
    // Federated objects have no managed table — `detectManagedDrift` could not
    // diff one if it wanted to. Counted apart from a real gap rather than
    // folded into it.
    if (isFederatedObject(obj)) { federated++; continue; }
    // [#44990] Never planned against the primary the engine would fall back to.
    const unavailable = unavailableDatasource(kernel, obj.name);
    if (unavailable !== null) {
      unbound++;
      notes.push(
        `${obj.name} of the installed app ${unavailable.package} is NOT in the plan below: the datasource `
        + `'${unavailable.datasource}' it is kept in could not be connected here.`,
      );
      continue;
    }
    const driver = engine.getDriverForObject(obj.name);
    if (!driver) { unbound++; continue; }
    if (!plannedDrivers.includes(driver)) { otherDriver++; continue; }
    const register = (driver as { registerObjectMetadata?: unknown }).registerObjectMetadata;
    if (ddlFree ? typeof register !== 'function' : typeof (driver as { syncSchema?: unknown }).syncSchema !== 'function') {
      unsupported++;
      continue;
    }
    try {
      if (ddlFree) (register as (objects: unknown[]) => void).call(driver, [obj]);
      else await engine.syncObjectSchema(obj.name);
      examined++;
    } catch (e: unknown) {
      failed++;
      const message = e instanceof Error ? e.message : String(e);
      failures.set(message, (failures.get(message) ?? 0) + 1);
    }
  }

  for (const [message, count] of failures) {
    notes.push(
      `The driver REFUSED schema registration for ${count} object(s) (${message}); `
      + 'those objects are NOT in the plan below.',
    );
  }

  const total = (objects as unknown[]).length;
  const coverage: SchemaMigrationCoverage = {
    registeredObjects: total,
    examinedObjects: examined,
    unexaminedObjects: total - examined,
    reasons: { federated, unbound, unsupported, otherDriver, failed },
  };

  if (coverage.unexaminedObjects > 0) {
    const why = [
      coverage.reasons.federated > 0 ? `${coverage.reasons.federated} federated (no managed table)` : null,
      coverage.reasons.otherDriver > 0 ? `${coverage.reasons.otherDriver} bound to a different datasource` : null,
      coverage.reasons.unbound > 0 ? `${coverage.reasons.unbound} bound to no driver` : null,
      coverage.reasons.unsupported > 0 ? `${coverage.reasons.unsupported} on a driver without schema registration` : null,
      coverage.reasons.failed > 0 ? `${coverage.reasons.failed} refused by their driver` : null,
    ].filter((s): s is string => s !== null);
    notes.push(
      `Coverage: ${coverage.examinedObjects} of ${coverage.registeredObjects} declared object(s) are in the diffed set; `
      + `${coverage.unexaminedObjects} are NOT (${why.join(', ')}). The plan below is PARTIAL — an empty result over `
      + 'those objects is UNMEASURED, not "in sync".',
    );
  }

  return { coverage, notes };
}

/** The registry member the engine installs the platform-global declaration through. */
interface PlatformGlobalDeclarationRegistry {
  setDeploymentPlatformGlobalObjects(names: Iterable<string>): {
    readonly replanned: readonly string[];
    readonly keptAuthoredColumn: readonly string[];
  };
}

/**
 * [ADR-0131 D7] Install the deployment's platform-global declaration on the
 * composed engine's registry — the step `ObjectQLPlugin.start()` takes first
 * (`installDeploymentPlatformGlobalObjects` there), taken here for a boot whose
 * engine `start()` the declaration composition suppressed. Returns the notes
 * the plan prints about it; none when nothing was declared and nothing refused.
 *
 * The same two pieces the engine uses, never a copy of either: core's one
 * reader, which fails closed (no service, an absent key, or a refused key
 * declare nothing), and the registry's re-plan of every registered object.
 * Installing a declaration the engine already installed re-plans nothing —
 * an object already planned without the column does not plan it again — so
 * `replanned` is non-empty exactly when this boot's engine had not installed
 * it.
 */
function installDeploymentPlatformGlobalObjects(kernel: unknown, registry: unknown): string[] {
  const notes: string[] = [];
  let service: unknown;
  try {
    service = (kernel as { getService?: (name: string) => unknown })?.getService?.call(kernel, 'org-scoping');
  } catch {
    service = undefined;
  }
  const reading = readDeploymentOrgScopingEntitlement(service);
  for (const refusal of reading.refused) {
    if (refusal.key !== 'platformGlobalObjects') continue;
    notes.push(`The org-scoping service's platformGlobalObjects declaration is REFUSED — ${refusal.problem}.`);
  }
  const declared = [...reading.platformGlobalObjects].sort();
  if (declared.length === 0) return notes;
  const install = (registry as Partial<PlatformGlobalDeclarationRegistry> | undefined)?.setDeploymentPlatformGlobalObjects;
  if (typeof install !== 'function') {
    notes.push(
      `The deployment declares ${declared.length} object(s) platform-global (${declared.join(', ')}), and the composed `
      + 'engine\'s registry cannot take that declaration, so they are planned WITH the organization column a served '
      + 'boot does not plan (ADR-0131 D7). The plan over them is UNMEASURED.',
    );
    return notes;
  }
  const { replanned, keptAuthoredColumn } = install.call(registry, reading.platformGlobalObjects);
  if (replanned.length > 0) {
    notes.push(
      `Planned ${replanned.length} object(s) the deployment declares platform-global (${[...replanned].sort().join(', ')}) `
      + 'with no organization column, as a served boot of this stack plans them (ADR-0131 D7): this boot\'s engine '
      + 'start(), where the engine installs the org-scoping service\'s declaration, did not run, so this pass did.',
    );
  }
  if (keptAuthoredColumn.length > 0) {
    notes.push(
      `The deployment declares ${[...keptAuthoredColumn].sort().join(', ')} platform-global, but each DECLARES its own `
      + 'organization_id: that column is the author\'s, so it stays planned (ADR-0131 D7).',
    );
  }
  return notes;
}
