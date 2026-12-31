// Copyright (c) 2025 ObjectStack. Licensed under the Apache-2.0 license.

import { Plugin, PluginContext } from './types.js';
import { createLogger, ObjectLogger } from './logger.js';
import type { LoggerConfig } from '@objectstack/spec/system';
import { ServiceRequirementDef } from '@objectstack/spec/system';
import { PluginLoader, PluginMetadata, ServiceLifecycle, ServiceFactory, PluginStartupResult } from './plugin-loader.js';
import { isNode, safeExit } from './utils/env.js';
import { CORE_FALLBACK_FACTORIES } from './fallbacks/index.js';
import {
    resolvePluginOrder,
    validateInitServiceContract,
    assertInitServiceRequirements,
    describeInitOrderFault,
} from './plugin-order.js';
import { dispatchHookIsolating, dispatchHookPropagating } from './hook-dispatch.js';
import { registerPluginByName } from './plugin-registration.js';
import { resolveTeardownOrder } from './teardown-order.js';
import { raceWithTimeout } from './timeout-guard.js';
import { isCloudManaged } from './stack-auth.js';

/**
 * The kernel service a DEGRADED boot's conclusion is published on (#16630).
 *
 * ## Why this exists at all
 *
 * `validateSystemRequirements()` below decides which `core` services are
 * missing and says so with `logger.warn`. That sentence was, until this
 * constant, the ONLY form the conclusion took — and a log line is not a datum:
 * the CLI's ready banner (`printServerReady`, `@objectstack/cli`) is emitted
 * from a different package with no data path back to here, so it printed a
 * green `✓ Server is ready` over a boot this method had just declared
 * degraded. Two statements about one boot, produced independently, and the
 * louder one was the wrong one. Measured twice within a day: objectui CI run
 * `34056438855` (auth plugin failed, no `sys_*` table, ready printed anyway)
 * and this repo's own published-artifact canary, run `34084559243`, where
 * `✓ Server is ready` printed ABOVE four boot warnings including this one.
 *
 * ## Why a service entry and not a new export
 *
 * The kernel's service registry is ALREADY the seam every boot fact crosses on
 * its way to that banner: `serve` reads `auth` (for the seeded dev admin) and
 * `seed-summary` (the per-source seed outcomes `@objectstack/runtime` stashes
 * the same way) off exactly this map, through the `getService` accessor this
 * class already publishes. Publishing here therefore adds no member and no
 * type to `@objectstack/core`'s public surface — the fact rides a boundary
 * that is already crossed.
 *
 * ## Reading it
 *
 * Present ⇔ this boot was degraded. `getService` THROWS when it is absent, and
 * absent is the healthy case, so every reader catches and treats the throw as
 * "nothing to report" — the same shape `serve` already uses for the two reads
 * above. The value is `{ missingCoreServices: string[] }`, frozen, holding the
 * very array the warning above rendered: a reader must ⛔ never re-derive which
 * services count as `core`, because that judgement is `ServiceRequirementDef`'s
 * and a second implementation of it is free to disagree with this one.
 *
 * Dotted, kernel-owned name on purpose: every capability service is a bare noun
 * (`auth`, `metadata`, `job`), and the two prefixes anything scans for are
 * `driver.` and `app.`, so this collides with neither.
 */
const DEGRADED_CAPABILITIES_SERVICE = 'kernel.degraded-capabilities';

/**
 * The three hooks `bootstrap()` dispatches once every plugin's `init()` and
 * `start()` has run, in this order — the hooks
 * {@link ObjectKernelConfig.bootPhaseHooks} withholds. Read only to NAME them in
 * the line a withholding boot logs; the dispatch sites in `bootstrap()` keep
 * their string literals, which is what `scripts/check-kernel-hook-pairs.mjs`
 * reads.
 */
const BOOT_PHASE_HOOKS = ['kernel:ready', 'kernel:bootstrapped', 'kernel:listening'] as const;

/**
 * Enhanced Kernel Configuration
 */
export interface ObjectKernelConfig {
    logger?: Partial<LoggerConfig>;
    
    /** Default plugin startup timeout in milliseconds */
    defaultStartupTimeout?: number;
    
    /**
     * Whether this kernel owns the process. It decides two things, always
     * together:
     *
     * - **Who installs the signal listeners.** When true (the default) the
     *   kernel listens for SIGINT, SIGTERM and SIGQUIT from construction until
     *   it stops: a signal drains it and then exits the process. Its listeners
     *   are removed when it reaches `stopped`, so a stopped kernel never
     *   handles a signal. When false the kernel installs none, and the host
     *   handles signals itself.
     * - **Who exits the process when a teardown times out.** When `shutdown()`
     *   overruns `shutdownTimeout`, a kernel with this option true logs the
     *   timeout and calls `process.exit(1)`. A kernel with it false does NOT
     *   exit the process: it logs the timeout at `error`, marks itself
     *   `stopped`, and `shutdown()` returns to the host, which decides whether
     *   the process exits. The hung teardown is not cancelled — it keeps
     *   running in the background and holds whatever it has not released yet,
     *   until it finishes or the host ends the process.
     *
     * Set it false when something else owns the process: a server framework
     * that installs its own signal handlers, or a host that runs several
     * kernels in one process and must not lose all of them when one teardown
     * hangs. Such a host exits the process itself when it decides to.
     * `shutdown()` never rejects under either setting.
     */
    gracefulShutdown?: boolean;
    
    /** Graceful shutdown timeout in milliseconds */
    shutdownTimeout?: number;
    
    /**
     * Whether a failed boot destroys every plugin whose `init()` ran, in
     * reverse init order and the database last — the same plugins a shutdown would destroy, whether
     * or not their `start()` ran or succeeded. Default `true`: an `init()` or
     * `start()` that throws or times out, the system-requirement check, and a
     * `kernel:ready`, `kernel:bootstrapped` or `kernel:listening` handler that
     * throws each fail the boot after that rollback. A plugin whose `init()`
     * threw or never ran is not destroyed, a plugin with no `destroy()` is
     * skipped, a `destroy()` that throws is logged and the rest still run, and
     * no plugin is destroyed twice. A failing `start()` rejects with an error
     * naming the plugin (its `cause` is the original); the other failures
     * reject with their own error, unwrapped. So a `destroy()` must tolerate
     * that its own `start()` never ran. `false`: a failing `start()` is logged
     * and the boot goes on without that plugin; any later failure rejects the
     * boot with the initialised plugins left as they are (the kernel is
     * `stopped` and `shutdown()` on it is a no-op), so the host owns whatever
     * they hold.
     */
    rollbackOnFailure?: boolean;
    
    /** Whether to skip strict system requirement validation (Critical for testing) */
    skipSystemValidation?: boolean;

    /**
     * Whether `bootstrap()` dispatches the three BOOT-PHASE hooks —
     * `kernel:ready`, `kernel:bootstrapped` and `kernel:listening` — once every
     * plugin's `init()` and `start()` has run. Default `true`: the boot is
     * exactly what it has always been. Only an explicit `false` withholds them;
     * absent or `undefined` is the default.
     *
     * `false` is for a host that needs a kernel's registered DEFINITIONS and
     * its started services, and nothing the boot phase does — for example a
     * repair kernel built for an environment whose normal boot cannot finish,
     * because a boot-phase handler throws, never settles, or outlasts the
     * host's own timeout.
     *
     * **What `false` withholds:** the kernel's dispatch of those three hooks,
     * and nothing else. `PluginContext.hook` still accepts a handler for them;
     * the handler is never called. So whatever a plugin does in such a handler
     * does not happen on this kernel: a definition it registers there is
     * ABSENT, the seeds, heals, reconciles, replays, schedulers and audits it
     * runs there do not run, and an HTTP server that opens its socket on
     * `kernel:listening` never listens. The boot logs one `warn` naming each
     * withheld hook and how many registered handlers it left uncalled, and its
     * completion line says the hooks were withheld.
     *
     * **What it guarantees:** the rest of `bootstrap()` runs unchanged —
     * dependency ordering, every plugin's `init()`, the core-service
     * fallbacks, every plugin's `start()` under the same timeout and rollback
     * rules, and the system-requirement check. So every service and every
     * definition a plugin registers in `init()` or `start()` is present, a
     * driver it connects there included, and the kernel is `running`.
     * `shutdown()` is unchanged: `kernel:shutdown` is dispatched, and every
     * plugin's `destroy()` and every `onShutdown()` handler runs. The kernel
     * itself waits on nothing a withheld hook would have done.
     *
     * **What it does NOT guarantee:** that the definitions equal a full boot's.
     * A plugin may register a definition in a boot-phase handler, and that
     * definition is absent here. That no handler does so on a given set of
     * plugins is a reading of that set, not a property of this option —
     * measure it for the plugins you compose. A `destroy()` or
     * `kernel:shutdown` handler that assumes its boot-phase handler ran must
     * tolerate that it did not. And it withholds the KERNEL's dispatch, not
     * the names: a plugin that calls `PluginContext.trigger` with one of them
     * itself still runs that hook's handlers.
     */
    bootPhaseHooks?: boolean;
}

/**
 * Enhanced ObjectKernel with Advanced Plugin Management
 * 
 * Extends the basic ObjectKernel with:
 * - Async plugin loading with validation
 * - Version compatibility checking
 * - Plugin signature verification
 * - Configuration validation (Zod)
 * - Factory-based dependency injection
 * - Service lifecycle management (singleton/transient/scoped)
 * - Circular dependency detection
 * - Lazy loading services
 * - Graceful shutdown
 * - Plugin startup timeout control
 * - Startup failure rollback
 * - Plugin health checks
 */
export class ObjectKernel {
    private plugins: Map<string, PluginMetadata> = new Map();
    private services: Map<string, any> = new Map();
    private hooks: Map<string, Array<(...args: any[]) => void | Promise<void>>> = new Map();
    private state: 'idle' | 'initializing' | 'running' | 'stopping' | 'stopped' = 'idle';
    /**
     * Set once `bootstrap()` has dispatched `kernel:ready` and every handler
     * has settled; read through {@link ObjectKernel.hasBootPhaseSettled}.
     */
    private kernelReadySettled = false;
    private logger: ObjectLogger;
    private context: PluginContext;
    private pluginLoader: PluginLoader;
    private config: ObjectKernelConfig;
    /**
     * Names of the plugins whose `init()` resolved, in init order: exactly the
     * plugins a failed boot destroys (`resolveTeardownOrder`), whether or not their
     * `start()` ran. Emptied by the rollback, so a second rollback destroys
     * nothing.
     */
    private initializedPlugins: Set<string> = new Set();
    /**
     * Plugin name -> elapsed milliseconds that plugin's `start()` took. These
     * are DURATIONS, never start instants; the old spelling `pluginStartTimes`
     * said the opposite of what it held.
     */
    private pluginStartupDurations: Map<string, number> = new Map();
    private shutdownHandlers: Array<() => Promise<void>> = [];
    /**
     * The teardown step `performShutdown()` is in, in the words of the
     * `Shutdown timed out` line: a hung teardown is found by its name.
     */
    private teardownStep = '';
    /**
     * The process signal listeners this kernel installed (`gracefulShutdown`),
     * kept so the kernel can take them back (#22286). Filled by
     * `registerShutdownSignals()` and emptied by `releaseShutdownSignals()` at
     * every transition into `stopped`. Before this map the listeners were
     * anonymous and never removed: every kernel a process built left three of
     * them behind, and each ran `process.exit(0)` on the next signal, so one
     * SIGTERM in a process that had built six kernels exited it six times —
     * the first exit landing while the live kernels were still draining.
     */
    private signalListeners: Map<NodeJS.Signals, () => void> = new Map();
    /**
     * Set by this kernel's own signal handler when IT starts the shutdown. Only
     * that handler exits the process, and only once (a repeated signal during
     * its drain is absorbed, not acted on).
     */
    private signalShutdownStarted = false;
    /**
     * Name of the plugin whose init() is currently executing (Phase 1 is
     * sequential, so at most one). Lets a getService miss during init name
     * the structural fault (#4131) instead of only the symptom.
     */
    private currentlyInitializing?: string;

    constructor(config: ObjectKernelConfig = {}) {
        this.config = {
            defaultStartupTimeout: 30000, // 30 seconds
            gracefulShutdown: true,
            shutdownTimeout: 60000, // 60 seconds
            rollbackOnFailure: true,
            ...config,
        };

        this.logger = createLogger(config.logger);
        this.pluginLoader = new PluginLoader(this.logger);
        
        // Initialize context
        this.context = {
            registerService: (name, service) => {
                this.registerService(name, service);
            },
            registerServiceFactory: (name, factory, lifecycle, dependencies) => {
                this.registerServiceFactory(name, factory, lifecycle, dependencies);
            },
            getService: <T>(name: string) => {
                // 1. Try direct service map first (synchronous cache)
                const service = this.services.get(name);
                if (service) {
                    return service as T;
                }

                // 2. Try to get from plugin loader cache (Sync access to factories)
                const loaderService = this.pluginLoader.getServiceInstance<T>(name);
                if (loaderService) {
                    // Cache it locally for faster next access
                    this.services.set(name, loaderService);
                    return loaderService;
                }

                // 3. Neither sync map has it. Two very different faults share
                //    this branch and MUST NOT share one message (#4085):
                //      (a) nothing ever registered `name` — a composition /
                //          ordering fault at the CALLER (e.g. a plugin reaching
                //          for `manifest` in init() before the engine plugin
                //          registered it);
                //      (b) `name` IS registered, as a factory that has not been
                //          instantiated yet — the caller merely used the wrong
                //          accessor and needs `getServiceAsync`.
                //    `pluginLoader.getService` is an `async` method, so its
                //    return value is ALWAYS a Promise and its internal
                //    "not found" rejection can never surface synchronously.
                //    Reading (a) off that Promise therefore reported every
                //    missing service as "is async - use await" — the wrong fix,
                //    pointing at the wrong layer. Decide from the registry
                //    instead, which is synchronous and authoritative.
                if (!this.pluginLoader.hasService(name)) {
                    throw new Error(
                        `[Kernel] Service '${name}' not found${this.describeInitOrderFault(name)}`
                    );
                }

                // Registered but not instantiated ⇒ factory-backed. Message
                // kept verbatim: callers that tolerate an async-only service
                // (console static assets, the HTTP dispatcher) match on
                // `is async`.
                throw new Error(`Service '${name}' is async - use await`);
            },
            replaceService: <T>(name: string, implementation: T): void => {
                const hasService = this.services.has(name) || this.pluginLoader.hasService(name);
                if (!hasService) {
                    throw new Error(`[Kernel] Service '${name}' not found. Use registerService() to add new services.`);
                }
                this.services.set(name, implementation);
                this.pluginLoader.replaceService(name, implementation);
                this.logger.info(`Service '${name}' replaced`, { service: name });
            },
            hook: (name, handler) => {
                if (!this.hooks.has(name)) {
                    this.hooks.set(name, []);
                }
                this.hooks.get(name)!.push(handler);
            },
            // PROPAGATING dispatch — the same shared loop `LiteKernel`'s
            // context.trigger runs, and deliberately WITHOUT a trace line:
            // `context.trigger` has never emitted one on either kernel, so no
            // logger is handed over (#5282).
            trigger: async (name, ...args) => {
                await dispatchHookPropagating(name, this.hooks.get(name) || [], undefined, args);
            },
            getServices: () => {
                return new Map(this.services);
            },
            getServiceScoped: <T>(name: string, scopeId: string): Promise<T> => {
                return this.pluginLoader.getService<T>(name, scopeId);
            },
            logger: this.logger,
            getKernel: () => this as any, // Type compatibility
        };

        this.pluginLoader.setContext(this.context);

        // Register shutdown handler
        if (this.config.gracefulShutdown) {
            this.registerShutdownSignals();
        }
    }

    /**
     * Register a plugin with enhanced validation
     *
     * Duplicate names OVERWRITE, with one `warn` naming both versions — the
     * declared contract in `plugin-registration.ts`, applied identically by
     * `LiteKernel.use()` (#9864, maintainer ruling 2026-08-19). The overwrite
     * itself is unchanged: it is what lets an app config's `plugins` entry
     * supersede a plugin the CLI auto-registered earlier in the same boot
     * (#9863). What changes is that it is no longer silent, and no longer
     * disagrees with the other kernel.
     */
    async use(plugin: Plugin): Promise<this> {
        if (this.state !== 'idle') {
            throw new Error('[Kernel] Cannot register plugins after bootstrap has started');
        }

        // Load plugin through enhanced loader
        const result = await this.pluginLoader.loadPlugin(plugin);

        if (!result.success || !result.plugin) {
            throw new Error(`Failed to load plugin: ${plugin.name} - ${result.error?.message}`);
        }

        const pluginMeta = result.plugin;
        const superseded = registerPluginByName(this.plugins, pluginMeta, this.logger);

        // [#9864] Suppressed for a superseding registration, deliberately. The
        // defect the ruling names is that this line printed TWICE for one
        // surviving plugin and so read as two plugins running; the `warn`
        // `registerPluginByName` just emitted says everything this line would
        // and says which instance survived. Suppressing it here makes the
        // count of `Plugin registered:` lines in a boot log equal the number
        // of plugins that will actually boot.
        if (superseded === undefined) {
            this.logger.info(`Plugin registered: ${pluginMeta.name}@${pluginMeta.version}`, {
                plugin: pluginMeta.name,
                version: pluginMeta.version,
            });
        }

        return this;
    }

    /**
     * Register a service instance directly
     */
    registerService<T>(name: string, service: T): this {
        if (this.services.has(name)) {
            throw new Error(`[Kernel] Service '${name}' already registered`);
        }
        this.services.set(name, service);
        this.pluginLoader.registerService(name, service);
        this.logger.info(`Service '${name}' registered`, { service: name });
        return this;
    }

    /**
     * Register a service factory with lifecycle management
     */
    registerServiceFactory<T>(
        name: string,
        factory: ServiceFactory<T>,
        lifecycle: ServiceLifecycle = ServiceLifecycle.SINGLETON,
        dependencies?: string[]
    ): this {
        this.pluginLoader.registerServiceFactory({
            name,
            factory,
            lifecycle,
            dependencies,
        });
        return this;
    }

    /**
     * Pre-inject in-memory fallbacks for 'core' services that were not registered
     * by plugins during Phase 1. Called before Phase 2 so that all core services
     * (e.g. 'metadata', 'cache', 'queue') are resolvable via ctx.getService()
     * when plugin start() methods execute.
     */
    private preInjectCoreFallbacks() {
        if (this.config.skipSystemValidation) return;
        for (const [serviceName, criticality] of Object.entries(ServiceRequirementDef)) {
            if (criticality !== 'core') continue;
            const hasService = this.services.has(serviceName) || this.pluginLoader.hasService(serviceName);
            if (!hasService) {
                const factory = CORE_FALLBACK_FACTORIES[serviceName];
                if (factory) {
                    const fallback = factory();
                    this.registerService(serviceName, fallback);
                    this.logger.debug(`[Kernel] Pre-injected in-memory fallback for '${serviceName}' before Phase 2`);
                }
            }
        }
    }

    /**
     * Validate Critical System Requirements
     */
    private validateSystemRequirements() {
        if (this.config.skipSystemValidation) {
            this.logger.debug('System requirement validation skipped');
            return;
        }

        this.logger.debug('Validating system service requirements...');
        const missingServices: string[] = [];
        const missingCoreServices: string[] = [];
        
        // Iterate through all defined requirements
        for (const [serviceName, criticality] of Object.entries(ServiceRequirementDef)) {
            const hasService = this.services.has(serviceName) || this.pluginLoader.hasService(serviceName);
            
            if (!hasService) {
                if (criticality === 'required') {
                    this.logger.error(`CRITICAL: Required service missing: ${serviceName}`);
                    missingServices.push(serviceName);
                } else if (criticality === 'core') {
                    // Auto-inject in-memory fallback if available
                    const factory = CORE_FALLBACK_FACTORIES[serviceName];
                    if (factory) {
                        const fallback = factory();
                        this.registerService(serviceName, fallback);
                        this.logger.warn(`Service '${serviceName}' not provided — using in-memory fallback`);
                    } else {
                        this.logger.warn(`CORE: Core service missing, functionality may be degraded: ${serviceName}`);
                        missingCoreServices.push(serviceName);
                    }
                } else {
                    this.logger.info(`Info: Optional service not present: ${serviceName}`);
                }
            }
        }

        if (missingServices.length > 0) {
            const errorMsg = `System failed to start. Missing critical services: ${missingServices.join(', ')}`;
            this.logger.error(errorMsg);
            throw new Error(errorMsg);
        }

        if (missingCoreServices.length > 0) {
            this.logger.warn(`System started with degraded capabilities. Missing core services: ${missingCoreServices.join(', ')}`);
            // [#16630] Say it as DATA as well as prose, so a reader outside this
            // package can report the same conclusion instead of contradicting
            // it. Same array, same moment — see DEGRADED_CAPABILITIES_SERVICE.
            this.publishDegradedCapabilities(missingCoreServices);
        }
        
        this.logger.info('System requirement check passed');
    }

    /**
     * Publish this boot's degraded-capabilities conclusion on
     * {@link DEGRADED_CAPABILITIES_SERVICE} — the data half of the warning
     * `validateSystemRequirements()` just logged (#16630).
     *
     * ⛔ Best-effort, and silent on failure BY DESIGN: this is a diagnostic
     * readout, and a readout must never be able to fail a boot that the kernel
     * has just decided is good enough to run. The one way `registerService`
     * can throw here is a name collision, which the guard above already
     * forecloses; the `catch` is there so that stays true if either ever
     * changes. (`recordSeedOutcome` in `@objectstack/runtime` states the same
     * rule for the same reason.)
     *
     * The value is FROZEN and holds a COPY. `getService` hands out the stored
     * reference, so an unfrozen live array would let any reader edit the
     * kernel's own record of what was missing — and this record exists
     * precisely so that two packages cannot disagree about it.
     */
    private publishDegradedCapabilities(missingCoreServices: string[]): void {
        try {
            if (
                this.services.has(DEGRADED_CAPABILITIES_SERVICE)
                || this.pluginLoader.hasService(DEGRADED_CAPABILITIES_SERVICE)
            ) {
                return;
            }
            this.registerService(
                DEGRADED_CAPABILITIES_SERVICE,
                Object.freeze({ missingCoreServices: Object.freeze([...missingCoreServices]) }),
            );
        } catch {
            /* diagnostic only — never let the readout break a boot */
        }
    }

    /**
     * Bootstrap the kernel with enhanced features
     */
    async bootstrap(): Promise<void> {
        if (this.state !== 'idle') {
            throw new Error('[Kernel] Kernel already bootstrapped');
        }

        // The cloud-managed fuse (ruling 6341690661 on #25083, Q2 → D): a
        // production boot with `OS_CLOUD_MANAGED=1` and no bound control plane
        // refuses here, before any plugin initialises — every kernel in the
        // process reads the one memoized fact. See `isCloudManaged()`.
        isCloudManaged();

        this.state = 'initializing';
        this.logger.info('Bootstrap started');

        try {
            // Check for circular dependencies
            const cycles = this.pluginLoader.detectCircularDependencies();
            if (cycles.length > 0) {
                this.logger.warn('Circular service dependencies detected:', { cycles });
            }

            // Resolve plugin dependencies
            const orderedPlugins = this.resolveDependencies();

            // Pre-Phase-1 ordering contract (ADR-0116, #4131): a plugin that
            // requires a service provided only by a later plugin fails HERE,
            // named, before any init side effects.
            validateInitServiceContract(orderedPlugins, (name) => this.hasAnyService(name));

            // Phase 1: Init - Plugins register services
            this.logger.info('Phase 1: Init plugins');
            for (const plugin of orderedPlugins) {
                await this.initPluginWithTimeout(plugin);
            }

            // Pre-inject in-memory fallbacks for 'core' services that were not
            // registered by any plugin during Phase 1. This ensures services like
            // 'metadata', 'cache', 'queue', etc. are always available when plugins
            // call ctx.getService() during their start() methods.
            this.preInjectCoreFallbacks();

            // Phase 2: Start - Plugins execute business logic
            this.logger.info('Phase 2: Start plugins');
            this.state = 'running';
            
            for (const plugin of orderedPlugins) {
                const result = await this.startPluginWithTimeout(plugin);
                
                if (!result.success) {
                    this.logger.error(`Plugin startup failed: ${plugin.name}`, result.error);
                    const origMsg = result.error instanceof Error ? result.error.message : String(result.error);
                    const origStack = result.error instanceof Error ? result.error.stack : '';
                    console.error(`[Kernel] Plugin startup failed: ${plugin.name}`, origMsg, origStack);

                    if (this.config.rollbackOnFailure) {
                        // `stopping` while the rollback runs, as the outer catch
                        // does: a `shutdown()` or a signal arriving from inside a
                        // `destroy()` is absorbed instead of destroying every
                        // plugin a second time.
                        this.state = 'stopping';
                        this.logger.warn('Rolling back initialised plugins...');
                        await this.rollbackInitializedPlugins();
                        // Propagate the original cause through the thrown error
                        // so callers (e.g. cloud auth-proxy) can surface the
                        // real failure instead of an opaque "rollback complete"
                        // string. Without this, every kernel-boot failure looks
                        // identical from the outside.
                        const err: any = new Error(
                            `Plugin ${plugin.name} failed to start - rollback complete: ${origMsg}`,
                        );
                        if (result.error instanceof Error) {
                            err.cause = result.error;
                            err.originalStack = origStack;
                        }
                        throw err;
                    }
                }
            }

            // Phase 3: Trigger kernel:ready hook
            this.validateSystemRequirements(); // Final check before ready

            // Phases 3 to 4 are the boot-phase hooks, and nothing follows them
            // but the completion line, so a host that asked for them withheld
            // stops here. What that does and does not guarantee is stated on
            // `ObjectKernelConfig.bootPhaseHooks`.
            if (this.config.bootPhaseHooks === false) {
                this.reportWithheldBootPhaseHooks();
                this.logger.info('✅ Bootstrap complete (boot-phase hooks withheld: bootPhaseHooks is false)');
                return;
            }

            this.logger.debug('Triggering kernel:ready hook');
            await this.context.trigger('kernel:ready');
            this.kernelReadySettled = true;

            // Phase 3.5: Trigger kernel:bootstrapped AFTER every kernel:ready
            // handler has settled — the "all synchronous bootstrap has settled"
            // anchor. Reconcile/backfill work that consumes data produced by a
            // later-starting plugin's kernel:ready handler belongs here, not in
            // kernel:ready (where handler order would race the data). NOTE: this
            // does NOT guarantee background app seed data has settled (an inline
            // seed that overruns OS_INLINE_SEED_BUDGET_MS finishes later) —
            // subscribe `app:seeded` for that. See
            // packages/spec/src/contracts/plugin-lifecycle-events.ts.
            this.logger.debug('Triggering kernel:bootstrapped hook');
            await this.context.trigger('kernel:bootstrapped');

            // Phase 4: Trigger kernel:listening hook AFTER all kernel:ready
            // handlers have completed. This is the cue for HTTP server
            // plugins to actually open the listening socket — by now every
            // other plugin has finished registering routes/middleware.
            // See `kernel:listening` docs in
            // packages/spec/src/contracts/plugin-lifecycle-events.ts
            // for the race-condition rationale.
            this.logger.debug('Triggering kernel:listening hook');
            await this.context.trigger('kernel:listening');

            this.logger.info('✅ Bootstrap complete');
        } catch (error) {
            // A boot that fails once a plugin's `init()` has run — a later
            // `init()`, the core-service fallbacks, the readiness check, or a
            // `kernel:ready` / `kernel:bootstrapped` / `kernel:listening`
            // handler — leaves every initialised plugin holding what it took in
            // `init()` and `start()`: an open pool, a connected driver, an armed
            // timer. This kernel is stopped for good below, so `shutdown()` on
            // it is a no-op and nothing else will ever destroy them: the failed
            // boot tears them down itself, through the SAME rollback a failing
            // `start()` runs (reverse init order, the plugins a shutdown would
            // destroy, a throwing `destroy()` logged and never replacing
            // `error`) and under the same `rollbackOnFailure` gate, so one
            // contract answers a failed boot at whatever phase it fails.
            //
            // `initializedPlugins` is empty once the Phase 2 branch above has
            // rolled back, so a boot that already rolled back never destroys a
            // plugin twice. Only a kernel still `initializing` or `running`
            // rolls back: a `shutdown()` that began mid-boot already owns the
            // destroys (`shutdown()` refuses an `initializing` kernel, so none
            // can begin during Phase 1). The `stopping` state holds the same
            // ownership the other way round — a `shutdown()` or a signal that
            // arrives during the rollback is absorbed (listeners stay installed
            // until `stopped`, below).
            if (
                this.config.rollbackOnFailure
                && (this.state === 'initializing' || this.state === 'running')
                && this.initializedPlugins.size > 0
            ) {
                this.state = 'stopping';
                this.logger.warn('Bootstrap failed after plugins initialised — rolling back initialised plugins...');
                await this.rollbackInitializedPlugins();
            }
            this.state = 'stopped';
            // A kernel whose boot failed is stopped for good (`shutdown()` on it
            // is a no-op), so this is the only place its listeners can go.
            this.releaseShutdownSignals();
            throw error;
        }
    }

    /**
     * The one line a `bootPhaseHooks: false` boot owes: which boot-phase hooks
     * this kernel did not dispatch, and how many registered handlers each one
     * left uncalled. A boot that skips work silently reads as a full boot to
     * whoever reads its log, so it says so once, here.
     *
     * `warn`, not `error`: what is missing is functional (handlers not run),
     * visible in this very line, and asked for by the host.
     */
    private reportWithheldBootPhaseHooks(): void {
        const withheldHandlers: Record<string, number> = {};
        for (const hook of BOOT_PHASE_HOOKS) {
            withheldHandlers[hook] = this.hooks.get(hook)?.length ?? 0;
        }
        const counts = BOOT_PHASE_HOOKS.map((hook) => `${hook}: ${withheldHandlers[hook]}`).join(', ');
        this.logger.warn(
            `Boot-phase hooks withheld (bootPhaseHooks is false); registered handlers not called: ${counts}. `
            + 'Nothing a plugin does in those hooks ran on this kernel, so a definition registered there is absent '
            + 'and a server that listens on kernel:listening is not listening.',
            { withheldHandlers },
        );
    }

    /**
     * Graceful shutdown with timeout
     */
    async shutdown(): Promise<void> {
        if (this.state === 'stopped' || this.state === 'stopping') {
            this.logger.warn('Kernel already stopped or stopping');
            return;
        }

        if (this.state !== 'running') {
            throw new Error('[Kernel] Kernel not running');
        }

        this.state = 'stopping';
        this.logger.info('Graceful shutdown started');

        // The ONE rejection that means "teardown hung". Created here so the
        // catch below can discriminate by IDENTITY (#5274): only this
        // `setTimeout` can produce this exact object, so no message match, no
        // `instanceof`, and nothing a plugin throws can ever impersonate it —
        // not even a handler throwing `new Error('Shutdown timeout exceeded')`.
        // That discrimination is the whole point: the catch used to be reached
        // by BOTH the timer and any exception escaping `performShutdown()`, and
        // it treated them identically — `process.exit(1)` under a log line
        // reading "Shutdown timed out" when nothing had timed out.
        const shutdownTimeoutError = new Error('Shutdown timeout exceeded');

        try {
            // Same guard as the startup races (#10604). It used to be hand-rolled
            // here, and the two copies had already drifted into doing opposite
            // halves of the same job: this one `unref()`d its timer and never
            // cleared it, so a won race left it armed to fire against a kernel
            // that was already 'stopped', while the startup site cleared and
            // never unref'd. `raceWithTimeout` does both halves, once.
            //
            // Dropping the `unref()` is the point, not a casualty of the merge:
            // an unref'd guard stops being a guard (#4813). If `performShutdown()`
            // hangs and nothing else keeps the loop alive, an unref'd timer lets
            // Node exit *silently* — no 'Shutdown timed out', no `exit(1)`, the
            // one branch that hard-exit was ever right for never reached.
            // Clearing on settle keeps it ref'd exactly while the race is
            // undecided, which is the property this timeout needs.
            await raceWithTimeout(
                this.performShutdown(),
                this.config.shutdownTimeout!,
                () => shutdownTimeoutError,
            );

            this.state = 'stopped';
            this.releaseShutdownSignals();
            this.logger.info('✅ Graceful shutdown complete');
        } catch (error) {
            this.state = 'stopped';
            this.releaseShutdownSignals();

            if (error === shutdownTimeoutError) {
                // GENUINE timeout: `performShutdown()` is still running and has
                // stopped making progress. Whether that ends the process
                // depends on who owns it, and the test is the one the
                // constructor uses to install the signal listeners, so a kernel
                // exits on a timeout exactly when it took the signals itself
                // (`ObjectKernelConfig.gracefulShutdown`).
                if (this.config.gracefulShutdown) {
                    // The kernel owns the process, which would otherwise hang
                    // holding whatever the teardown failed to release.
                    // Hard-exit stays — it is the only branch it was ever
                    // right for.
                    this.logger.error(`Shutdown timed out waiting for ${this.teardownStep} — forcing exit`, error as Error);
                    // Flush logger then hard-exit; the process would otherwise hang
                    await this.logger.destroy();
                    process.exit(1);
                } else {
                    // The host owns the process. Exiting here would end every
                    // other kernel and workload it runs over one hung
                    // teardown, so the kernel reports, stays `stopped` and
                    // returns. Nothing here acts on the abandoned teardown
                    // again: `performShutdown()` changes no state when it
                    // finishes, and the kernel's own later log lines from it
                    // reach the console only, the file stream having been
                    // closed in `finally`.
                    this.logger.error(
                        `Shutdown timed out after ${this.config.shutdownTimeout}ms waiting for ${this.teardownStep} — the kernel is stopped but its teardown is still running in the background and may still hold what it has not released; gracefulShutdown is false, so the host owns the process and it is NOT being exited — the host decides whether it exits`,
                        error as Error,
                    );
                }
            } else {
                // NOT a timeout. `performShutdown()` isolates every teardown
                // step it owns (hook dispatch, each destroy(), each shutdown
                // handler), so reaching here means something outside those
                // loops failed — the teardown is over either way, and there is
                // nothing hung to escape from. Killing the host process here
                // would take away the embedding host's (cloud auth-proxy, CLI,
                // a test runner) chance to do its own cleanup, over a fault
                // that did not require it. Log and return down the normal
                // path; `shutdown()` still never rejects.
                this.logger.error(
                    'Shutdown finished with an unexpected teardown error — the kernel is stopped and the process is NOT being exited; some cleanup may not have run',
                    error as Error,
                );
            }
        } finally {
            await this.logger.destroy();
        }
    }

    /**
     * Check health of a specific plugin
     */
    async checkPluginHealth(pluginName: string): Promise<any> {
        return await this.pluginLoader.checkPluginHealth(pluginName);
    }

    /**
     * Check health of all plugins
     */
    async checkAllPluginsHealth(): Promise<Map<string, any>> {
        const results = new Map();
        
        for (const pluginName of this.plugins.keys()) {
            const health = await this.checkPluginHealth(pluginName);
            results.set(pluginName, health);
        }
        
        return results;
    }

    /**
     * Per-plugin startup durations: plugin name -> elapsed milliseconds that
     * plugin's `start()` took. Not start instants -- see
     * {@link PluginStartupResult.durationMs}.
     */
    getPluginStartupDurations(): Map<string, number> {
        return new Map(this.pluginStartupDurations);
    }

    /**
     * Get plugin startup metrics
     *
     * @deprecated Renamed to {@link ObjectKernel.getPluginStartupDurations},
     * which states what the values are. Retained as a delegating alias so
     * nothing has to change on this release; slated for removal.
     */
    getPluginMetrics(): Map<string, number> {
        return this.getPluginStartupDurations();
    }

    /**
     * Whether a plugin with the given name has been registered on this kernel.
     *
     * Registration happens synchronously in `use()` before any plugin's
     * `start()` runs, so a plugin may use this during its own start() to make
     * composition-dependent decisions deterministically — e.g. the dispatcher
     * bridge cedes `${prefix}/discovery` to `com.objectstack.rest.api` when
     * both are mounted (ADR-0076 D11: single owner per route, not
     * first-registration-wins).
     */
    hasPlugin(name: string): boolean {
        return this.plugins.has(name);
    }

    /**
     * Get a service (sync helper)
     */
    getService<T>(name: string): T {
        return this.context.getService<T>(name);
    }

    /**
     * Get a service asynchronously (supports factories)
     */
    async getServiceAsync<T>(name: string, scopeId?: string): Promise<T> {
        return await this.pluginLoader.getService<T>(name, scopeId);
    }

    /**
     * Clear all scoped service instances for a given scope (e.g., environmentId).
     * Releases driver connections and metadata caches for idle projects.
     */
    clearScope(scopeId: string): void {
        this.pluginLoader.clearScope(scopeId);
    }

    /**
     * Check if kernel is running
     */
    isRunning(): boolean {
        return this.state === 'running';
    }

    /**
     * Get kernel state
     */
    getState(): string {
        return this.state;
    }

    /**
     * Whether `bootstrap()` dispatches the boot-phase hooks — `kernel:ready`,
     * `kernel:bootstrapped` and `kernel:listening` — once every plugin's
     * `start()` has run: `false` exactly when {@link ObjectKernelConfig.bootPhaseHooks}
     * is `false`, `true` otherwise.
     *
     * Read-only; the option is fixed at construction. It is for a plugin that
     * leaves part of its start to one of those hooks and must know, during its
     * own `start()`, that the hook will come; where the answer is `false`, it
     * keeps that work in `start()`.
     */
    dispatchesBootPhaseHooks(): boolean {
        return this.config.bootPhaseHooks !== false;
    }

    /**
     * Whether this kernel's boot has passed `phase`: the hook was dispatched,
     * every handler of it settled, and the kernel is still running.
     *
     * Only `'kernel:ready'` is answered; any other phase answers `false`. By
     * then every plugin's `start()` and every `kernel:ready` handler has run,
     * so something a plugin publishes in either place and is still absent
     * will not appear later in this boot: "not published yet" has become
     * "not published". `false` means "not known to be past it", never "it
     * failed": a kernel still booting, one bootstrapped with
     * {@link ObjectKernelConfig.bootPhaseHooks} `false` (the hook never fires),
     * and a stopped kernel all answer `false`.
     *
     * Read-only, and meant to be read when it is needed, never cached.
     */
    hasBootPhaseSettled(phase: 'kernel:ready'): boolean {
        if (phase !== 'kernel:ready') return false;
        return this.kernelReadySettled && this.state === 'running';
    }

    // Private methods

    private async initPluginWithTimeout(plugin: PluginMetadata): Promise<void> {
        const timeout = plugin.startupTimeout || this.config.defaultStartupTimeout!;

        this.logger.debug(`Init: ${plugin.name}`, { plugin: plugin.name });

        // Authoritative init-service check (#4131): Phase 1 is sequential,
        // so a required service absent NOW is absent for this init.
        assertInitServiceRequirements(plugin, (name) => this.hasAnyService(name));

        this.currentlyInitializing = plugin.name;
        try {
            await this.raceStartupTimeout(
                plugin.init(this.context),
                timeout,
                `Plugin ${plugin.name} init`
            );
            this.initializedPlugins.add(plugin.name);
        } finally {
            this.currentlyInitializing = undefined;
        }
    }

    /**
     * Race a plugin lifecycle hook against its startup-timeout guard, and
     * reclaim the guard the moment the race settles (#4813).
     *
     * The guard used to be armed and then abandoned: when the plugin won the
     * race, its `setTimeout` stayed ref'd in the event loop for the full
     * `startupTimeout`, so every process idled that long after its work was
     * done. One `os migrate` finished in 3s and then sat for 120s
     * (`ObjectQLPlugin.startupTimeout`), held open by 8 orphaned guards — one
     * per init plus one per start.
     *
     * Clearing on settle rather than `unref()`-ing at arm time is deliberate.
     * An unref'd guard also stops pinning the loop, but it stops being a guard
     * as well: if the hook never settles and nothing else keeps the loop alive,
     * Node exits before the timer can fire and the timeout is never reported.
     * The guard has to stay ref'd exactly as long as the race is undecided,
     * which is what clearing on settle expresses.
     *
     * Clearing the timer was only half of it, though (#10604): the promise the
     * race still holds a reaction on has to SETTLE, or it and that reaction are
     * retained past the end of the run — two leaking promises per boot, which
     * is what `vitest --detectAsyncLeaks` names here. Both halves now live in
     * `TimeoutGuard.reclaim()`, shared with `shutdown()`, so the two sites
     * cannot drift into doing one half each again.
     *
     * `limitNow` is asked when the limit runs out (#46946). A plugin whose
     * start waits for work that is under way, and that has a sign of it, raises
     * its own `startupTimeout` meanwhile, and the race goes on for the rest of
     * the higher limit. A limit nobody raised ends the hook at once, as before,
     * and so does a plugin that is stuck, because it raises nothing.
     */
    private async raceStartupTimeout<T>(
        operation: T | PromiseLike<T>,
        timeout: number,
        what: string,
        limitNow: () => number = () => timeout
    ): Promise<T> {
        const startedAt = Date.now();
        let limit = timeout;
        let wait = timeout;
        for (;;) {
            const expired = new Error(`${what} timeout after ${limit}ms`);
            try {
                return await raceWithTimeout(operation, wait, () => expired);
            } catch (error) {
                if (error !== expired) throw error;
                const raised = limitNow();
                const left = raised - (Date.now() - startedAt);
                if (!(raised > limit) || left <= 0) throw error;
                limit = raised;
                // Never sooner than a tenth of a second: a limit that rises
                // with the clock leaves next to nothing each time it is asked.
                wait = Math.max(left, 100);
            }
        }
    }

    /**
     * Whether a service is resolvable on this kernel right now — direct
     * registration or a loader-registered factory. Backs the init-service
     * contract checks (#4131).
     */
    private hasAnyService(name: string): boolean {
        return this.services.has(name) || this.pluginLoader.hasService(name);
    }

    /**
     * When a getService miss happens while a plugin's init() is running,
     * append the structural diagnosis (#4131): which plugin was initializing,
     * and — when a composed plugin declares the service — who provides it.
     * Empty string outside Phase 1, so non-boot messages stay unchanged.
     */
    private describeInitOrderFault(serviceName: string): string {
        return describeInitOrderFault(this.currentlyInitializing, this.plugins.values(), serviceName);
    }

    private async startPluginWithTimeout(plugin: PluginMetadata): Promise<PluginStartupResult> {
        if (!plugin.start) {
            return { success: true, pluginName: plugin.name };
        }

        const timeout = plugin.startupTimeout || this.config.defaultStartupTimeout!;
        const startTime = Date.now();
        
        this.logger.debug(`Start: ${plugin.name}`, { plugin: plugin.name });
        
        try {
            await this.raceStartupTimeout(
                plugin.start(this.context),
                timeout,
                `Plugin ${plugin.name} start`,
                () => plugin.startupTimeout || timeout
            );

            const duration = Date.now() - startTime;
            this.pluginStartupDurations.set(plugin.name, duration);
            
            this.logger.debug(`Plugin started: ${plugin.name} (${duration}ms)`);
            
            return {
                success: true,
                pluginName: plugin.name,
                durationMs: duration,
            };
        } catch (error) {
            const duration = Date.now() - startTime;
            const isTimeout = (error as Error).message.includes('timeout');
            
            return {
                success: false,
                pluginName: plugin.name,
                error: error as Error,
                durationMs: duration,
                timedOut: isTimeout,
            };
        }
    }

    /**
     * Destroy every plugin whose `init()` resolved, in reverse init order with
     * the database closed last (`resolveTeardownOrder`) — started or not, as a shutdown would — then forget them, so a second call
     * destroys nothing. A plugin with no `destroy()` is skipped; one that
     * throws is logged at `error` and the rest still run. The caller rethrows
     * the boot error, so nothing here replaces it.
     */
    private async rollbackInitializedPlugins(): Promise<void> {
        const pluginsToRollback = resolveTeardownOrder(
            [...this.initializedPlugins].flatMap((name) => this.plugins.get(name) ?? []),
        );
        this.initializedPlugins.clear();

        for (const plugin of pluginsToRollback) {
            const pluginName = plugin.name;
            if (plugin.destroy) {
                try {
                    this.logger.debug(`Rollback: ${pluginName}`);
                    await plugin.destroy();
                } catch (error) {
                    this.logger.error(`Rollback failed for ${pluginName}`, error as Error);
                }
            }
        }
    }

    /**
     * Dispatch `kernel:shutdown`, ISOLATING failures: a handler that throws is
     * logged and the remaining handlers still run (#5274).
     *
     * This is a per-hook judgement, deliberately NOT the bare awaited loop
     * `context.trigger` runs for every other hook — the boot-path hooks
     * (`kernel:ready`, `kernel:bootstrapped`, `kernel:listening`) keep
     * propagating, because everything dispatched before "✅ Bootstrap complete"
     * is a precondition of that claim and swallowing a throw there only hides
     * the failure behind a process reporting success (#5170, #5257).
     *
     * On the teardown path there is no "refuse to proceed" left to buy. What is
     * queued behind a failing shutdown handler is the rest of the cleanup —
     * every other subscriber, then each plugin's `destroy()` in reverse order —
     * which is what flushes buffers, closes connections and releases locks. So
     * one bad handler must not amplify into leaked resources and unflushed
     * writes. Same reasoning, same wording, same `Hook handler failed:
     * kernel:shutdown` log line as `LiteKernel`'s dispatch site, which reaches
     * the isolating dispatcher through `ObjectKernelBase.triggerHook` (#5257).
     *
     * Until #5282 "same wording" was literally that — the loop was typed out a
     * second time here, because `ObjectKernel` does not extend
     * `ObjectKernelBase` (only `LiteKernel` does) and owns its own `hooks` map,
     * so the base's `protected triggerHook` is out of reach. The loop now lives
     * in {@link dispatchHookIsolating}, which BOTH sides call: the storage is
     * still two maps (deliberately — unifying it was out of #5282's scope), but
     * "isolating" is one implementation, so it can no longer drift on one
     * kernel while the other keeps the old shape. That drift is exactly the bug
     * #5170 / #5257 / #5274 each closed one hook at a time, and the paired-pin
     * gate (`scripts/check-kernel-hook-pairs.mjs`) covers the residue.
     */
    private async triggerShutdownHookIsolating(): Promise<void> {
        await dispatchHookIsolating('kernel:shutdown', this.hooks.get('kernel:shutdown') || [], this.logger);
    }

    private async performShutdown(): Promise<void> {
        // Trigger shutdown hook — ISOLATING dispatch, see the method's own
        // rationale. The two loops below already isolate per plugin and per
        // handler; before #5274 this line was the one teardown step that did
        // not, so a single throwing subscriber skipped BOTH of them.
        this.teardownStep = 'a kernel:shutdown handler';
        await this.triggerShutdownHookIsolating();

        // Destroy plugins in reverse registration order, the database last.
        for (const plugin of resolveTeardownOrder(this.plugins.values())) {
            if (plugin.destroy) {
                this.teardownStep = `plugin '${plugin.name}' to stop`;
                this.logger.debug(`Destroy: ${plugin.name}`, { plugin: plugin.name });
                try {
                    await plugin.destroy();
                } catch (error) {
                    this.logger.error(`Error destroying plugin ${plugin.name}`, error as Error);
                }
            }
        }

        // Execute custom shutdown handlers
        this.teardownStep = 'an onShutdown() handler';
        for (const handler of this.shutdownHandlers) {
            try {
                await handler();
            } catch (error) {
                this.logger.error('Shutdown handler error', error as Error);
            }
        }
    }

    /**
     * Topological order over `dependencies` (hard) + `optionalDependencies`
     * (order-if-present) — ADR-0116, #4131. One implementation shared with
     * LiteKernel via `plugin-order.ts`.
     */
    private resolveDependencies(): PluginMetadata[] {
        return resolvePluginOrder(this.plugins);
    }

    /**
     * Listen for the shutdown signals for as long as this kernel lives (#22286).
     * Each listener is kept in `signalListeners`, so `releaseShutdownSignals()`
     * can remove exactly the ones this kernel added and nobody else's.
     */
    private registerShutdownSignals(): void {
        if (!isNode) return;
        const signals: NodeJS.Signals[] = ['SIGINT', 'SIGTERM', 'SIGQUIT'];
        for (const signal of signals) {
            const listener = () => { void this.handleShutdownSignal(signal); };
            this.signalListeners.set(signal, listener);
            process.on(signal, listener);
        }
    }

    /**
     * Give the process's signals back: remove every listener this kernel added.
     * Idempotent. Called at each transition into `stopped` and deliberately NOT
     * when the drain begins — while the kernel is `stopping` its listener is
     * what absorbs a repeated signal (a terminal's Ctrl-C can arrive twice: once
     * to the process group and once from a parent that forwards it). With no
     * listener left, Node's default action would end the process mid-drain.
     */
    private releaseShutdownSignals(): void {
        for (const [signal, listener] of this.signalListeners) {
            process.removeListener(signal, listener);
        }
        this.signalListeners.clear();
    }

    /**
     * One signal, at most one exit — and only from the handler that started
     * the drain. A kernel that is already `stopping` or `stopped` when the
     * signal arrives was stopped by someone else (the host calling
     * `shutdown()`), who owns what happens next: exiting here would cut that
     * drain short, which is how the first of six exits used to land.
     */
    private async handleShutdownSignal(signal: NodeJS.Signals): Promise<void> {
        if (this.signalShutdownStarted) {
            this.logger.warn(`Shutdown already in progress, ignoring ${signal}`);
            return;
        }
        if (this.state === 'stopping' || this.state === 'stopped') {
            this.logger.warn(
                `Received ${signal} while the kernel is already ${this.state} — whoever is stopping it decides what follows; this kernel will not exit the process`,
            );
            return;
        }

        this.signalShutdownStarted = true;
        this.logger.info(`Received ${signal} - initiating graceful shutdown`);

        try {
            await this.shutdown();
            safeExit(0);
        } catch (error) {
            this.logger.error('Shutdown failed', error as Error);
            safeExit(1);
        }
    }

    /**
     * Register a custom shutdown handler
     */
    onShutdown(handler: () => Promise<void>): void {
        this.shutdownHandlers.push(handler);
    }
}
