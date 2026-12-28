// Copyright (c) 2025 ObjectStack. Licensed under the Apache-2.0 license.

import { Plugin, PluginContext } from './types.js';
import type { Logger } from '@objectstack/spec/contracts';
import { parseSignature } from './security/plugin-artifact-signature.js';
import { pluginArtifactVerdict } from './security/plugin-artifact-verdict.js';
import { ServiceCreation } from './service-creation.js';
import { serviceNotRegisteredError } from './service-not-registered.js';
import { assertPluginContract } from './plugin-contract.js';
import { SEMVER_2_0_0_VERSION_PATTERN } from '@objectstack/spec/kernel';

/**
 * Service Lifecycle Types
 * Defines how services are instantiated and managed
 */
export enum ServiceLifecycle {
    /** Single instance shared across all requests */
    SINGLETON = 'singleton',
    /** New instance created for each request */
    TRANSIENT = 'transient',
    /** New instance per scope (e.g., per HTTP request) */
    SCOPED = 'scoped',
}

/**
 * Service Factory
 * Function that creates a service instance
 */
export type ServiceFactory<T = any> = (ctx: PluginContext, scopeId?: string) => T | Promise<T>;

/**
 * Service Registration Options
 */
export interface ServiceRegistration {
    name: string;
    factory: ServiceFactory;
    lifecycle: ServiceLifecycle;
    dependencies?: string[];
}

/**
 * Plugin Metadata with Enhanced Features
 */
export interface PluginMetadata extends Plugin {
    /** Semantic version (e.g., "1.0.0") */
    version: string;

    // `configSchema` was retired on 2026-08-27 (ADR-0049 enforce-or-remove;
    // recorded in ADR-0025 §3.7): the loader's only call passed no config and
    // no caller could — plugin factories close over their config, so the
    // kernel never receives it. Plugins parse their own config at their own
    // seam instead (the `packages/rest` pattern). Re-declaring a kernel-owned
    // config-validation surface is a fresh decision for the day the ADR-0025
    // distribution layer lands.

    /**
     * The detached signature its artifact verified under. Not a verification
     * by itself: the loader refuses a plugin carrying one unless the host that
     * verified the artifact recorded that verdict against this object
     * (`recordPluginArtifactVerdict`). Leave it unset on a plugin you register
     * yourself.
     */
    signature?: string;
    
    /** Plugin health check function */
    healthCheck?(): Promise<PluginHealthStatus>;
    
    /** Startup timeout in milliseconds (default: 30000) */
    startupTimeout?: number;

    // `hotReloadable` was retired on 2026-08-27 (#12587, same ADR-0049 batch):
    // declared and documented with zero reads — `HotReloadManager.reloadPlugin`
    // gates only on its own registered reload configs, so `hotReloadable:
    // false` was hot-reloaded identically to `true`. Reload participation is
    // governed solely by `HotReloadManager.registerReloadConfig`.
}

/**
 * Plugin Health Status
 */
export interface PluginHealthStatus {
    healthy: boolean;
    message?: string;
    details?: Record<string, any>;
    lastCheck?: Date;
}

/**
 * Plugin Load Result
 */
export interface PluginLoadResult {
    success: boolean;
    plugin?: PluginMetadata;
    error?: Error;
    loadTime?: number;
}

/**
 * Plugin Startup Result
 *
 * [#16059] DECLARED BY THE SPEC, re-exported here.
 *
 * This interface used to be hand-written in this file, and its twin lived in
 * `packages/spec/src/kernel/startup-orchestrator.zod.ts` describing a different
 * shape (a `plugin: { name, version }` object, a required `durationMs`, a
 * `health` member for a probe system that does not exist). The maintainer ruling
 * on #16059 (director seat, decision batch #60, 2026-09-06) re-declared the
 * SCHEMA against what this package actually ships and made the type flow one
 * way — spec to core — so the two cannot drift apart again.
 *
 * The members carry over unchanged — `pluginName`, `success`, optional
 * `durationMs`, `timedOut`, and `error`, which the spec declares as the
 * serializable projection (`name` / `message` / `stack` / `code`) that a thrown
 * `Error` satisfies structurally, so `ObjectKernel` keeps handing the live
 * instance through and `instanceof Error` keeps narrowing at the read site.
 *
 * One member does NOT carry over: the deprecated `startTime` alias, which held
 * the same elapsed milliseconds as `durationMs` under a name that promises an
 * instant. The spec tombstones it rather than mirroring it —
 * `check:duration-unit-keys` refuses an elapsed number whose key name carries
 * no unit, and neither of that rule's schema-declared exemptions fits — so the
 * L1 window closes here and `ObjectKernel` no longer populates it.
 */
export type { PluginStartupResult } from '@objectstack/spec/kernel';

/**
 * Version Compatibility Result
 */
export interface VersionCompatibility {
    compatible: boolean;
    pluginVersion: string;
    requiredVersion?: string;
    message?: string;
}

/** Services of which callers share one instance: the singletons, or those of one scope. */
interface SharedServices {
    instances: Map<string, any>;
    /** Factories still running. A caller that finds one waits for it. */
    creating: Map<string, ServiceCreation>;
}

/**
 * Enhanced Plugin Loader
 * Provides advanced plugin loading capabilities with validation, security, and lifecycle management
 */
export class PluginLoader {
    private logger: Logger;
    private context?: PluginContext;
    private loadedPlugins: Map<string, PluginMetadata> = new Map();
    private serviceFactories: Map<string, ServiceRegistration> = new Map();
    private serviceInstances: Map<string, any> = new Map();
    /** Singletons whose factory is still running. */
    private creatingServices: Map<string, ServiceCreation> = new Map();
    private scopedServices: Map<string, SharedServices> = new Map();

    constructor(logger: Logger) {
        this.logger = logger;
    }

    /**
     * Set the plugin context for service factories
     */
    setContext(context: PluginContext): void {
        this.context = context;
    }

    /**
     * Get a synchronous service instance if it exists (Sync Helper)
     */
    getServiceInstance<T>(name: string): T | undefined {
        return this.serviceInstances.get(name) as T;
    }

    /**
     * Load a plugin asynchronously with validation
     */
    async loadPlugin(plugin: Plugin): Promise<PluginLoadResult> {
        const startTime = Date.now();
        
        try {
            this.logger.info(`Loading plugin: ${plugin.name}`);
            
            // Convert to PluginMetadata
            const metadata = this.toPluginMetadata(plugin);
            
            // Validate plugin structure
            this.validatePluginStructure(metadata);
            
            // Validate against the DECLARED contract (#16049)
            this.validatePluginContract(metadata);
            
            // Check version compatibility
            const versionCheck = this.checkVersionCompatibility(metadata);
            if (!versionCheck.compatible) {
                throw new Error(`Version incompatible: ${versionCheck.message}`);
            }
            
            // Verify signature if provided
            if (metadata.signature) {
                await this.verifyPluginSignature(metadata);
            }
            
            // Store loaded plugin
            this.loadedPlugins.set(metadata.name, metadata);
            
            const loadTime = Date.now() - startTime;
            this.logger.info(`Plugin loaded: ${plugin.name} (${loadTime}ms)`);
            
            return {
                success: true,
                plugin: metadata,
                loadTime,
            };
        } catch (error) {
            this.logger.error(`Failed to load plugin: ${plugin.name}`, error as Error);
            return {
                success: false,
                error: error as Error,
                loadTime: Date.now() - startTime,
            };
        }
    }

    /**
     * Register a service with factory function
     */
    registerServiceFactory(registration: ServiceRegistration): void {
        if (this.serviceFactories.has(registration.name)) {
            throw new Error(`Service factory '${registration.name}' already registered`);
        }
        
        this.serviceFactories.set(registration.name, registration);
        this.logger.debug(`Service factory registered: ${registration.name} (${registration.lifecycle})`);
    }

    /**
     * Get or create a service instance based on lifecycle type
     */
    async getService<T>(name: string, scopeId?: string): Promise<T> {
        const registration = this.serviceFactories.get(name);
        
        if (!registration) {
            // Fall back to static service instances
            const instance = this.serviceInstances.get(name);
            if (!instance) {
                // [#13905] The ONE rejection on this method that means "nothing
                // was ever registered under this name". Branded so a caller
                // holding only the rejection can tell it from a service that IS
                // registered and failed to construct (a factory that threw, a
                // missing scope id, an unset context, a circular dependency) —
                // which all reject from below, unbranded, and so stay loud.
                // The message is unchanged; the discriminator rides beside it.
                // ⛔ Not message text: see `service-not-registered.ts` for why
                // this repo does not classify a resolution fault by matching on
                // it.
                throw serviceNotRegisteredError(name);
            }
            return instance as T;
        }
        
        switch (registration.lifecycle) {
            case ServiceLifecycle.SINGLETON:
                return await this.getSingletonService<T>(registration);
                
            case ServiceLifecycle.TRANSIENT:
                return await this.createTransientService<T>(registration);
                
            case ServiceLifecycle.SCOPED:
                if (!scopeId) {
                    throw new Error(`Scope ID required for scoped service '${name}'`);
                }
                return await this.getScopedService<T>(registration, scopeId);
                
            default:
                throw new Error(`Unknown service lifecycle: ${registration.lifecycle}`);
        }
    }

    /**
     * Register a static service instance (legacy support)
     */
    registerService(name: string, service: any): void {
        if (this.serviceInstances.has(name)) {
            throw new Error(`Service '${name}' already registered`);
        }
        this.serviceInstances.set(name, service);
    }

    /**
     * Replace an existing service instance.
     * Used by optimization plugins to swap kernel internals.
     * @throws Error if service does not exist
     */
    replaceService(name: string, service: any): void {
        if (!this.hasService(name)) {
            throw new Error(`Service '${name}' not found`);
        }
        this.serviceInstances.set(name, service);
    }

    /**
     * Check if a service is registered (either as instance or factory)
     */
    hasService(name: string): boolean {
        return this.serviceInstances.has(name) || this.serviceFactories.has(name);
    }

    /**
     * Detect circular dependencies in service factories
     * Note: This only detects cycles in service dependencies, not plugin dependencies.
     * Plugin dependency cycles are detected in the kernel's resolveDependencies method.
     */
    detectCircularDependencies(): string[] {
        const cycles: string[] = [];
        const visited = new Set<string>();
        const visiting = new Set<string>();
        
        const visit = (serviceName: string, path: string[] = []) => {
            if (visiting.has(serviceName)) {
                const cycle = [...path, serviceName].join(' -> ');
                cycles.push(cycle);
                return;
            }
            
            if (visited.has(serviceName)) {
                return;
            }
            
            visiting.add(serviceName);
            
            const registration = this.serviceFactories.get(serviceName);
            if (registration?.dependencies) {
                for (const dep of registration.dependencies) {
                    visit(dep, [...path, serviceName]);
                }
            }
            
            visiting.delete(serviceName);
            visited.add(serviceName);
        };
        
        for (const serviceName of this.serviceFactories.keys()) {
            visit(serviceName);
        }
        
        return cycles;
    }

    /**
     * Check plugin health
     */
    async checkPluginHealth(pluginName: string): Promise<PluginHealthStatus> {
        const plugin = this.loadedPlugins.get(pluginName);
        
        if (!plugin) {
            return {
                healthy: false,
                message: 'Plugin not found',
                lastCheck: new Date(),
            };
        }
        
        if (!plugin.healthCheck) {
            return {
                healthy: true,
                message: 'No health check defined',
                lastCheck: new Date(),
            };
        }
        
        try {
            const status = await plugin.healthCheck();
            return {
                ...status,
                lastCheck: new Date(),
            };
        } catch (error) {
            return {
                healthy: false,
                message: `Health check failed: ${(error as Error).message}`,
                lastCheck: new Date(),
            };
        }
    }

    /**
     * Clear scoped services for a scope
     */
    clearScope(scopeId: string): void {
        this.scopedServices.delete(scopeId);
        this.logger.debug(`Cleared scope: ${scopeId}`);
    }

    /**
     * Get all loaded plugins
     */
    getLoadedPlugins(): Map<string, PluginMetadata> {
        return new Map(this.loadedPlugins);
    }

    // Private helper methods

    private toPluginMetadata(plugin: Plugin): PluginMetadata {
        // Fix: Do not use object spread {...plugin} as it destroys the prototype chain for Class-based plugins.
        // Instead, cast the original object and inject default values if missing.
        const metadata = plugin as PluginMetadata;
        
        if (!metadata.version) {
            metadata.version = '0.0.0';
        }
        
        return metadata;
    }

    private validatePluginStructure(plugin: PluginMetadata): void {
        if (!plugin.name) {
            throw new Error('Plugin name is required');
        }
        
        if (!plugin.init) {
            throw new Error('Plugin init function is required');
        }
        
        if (!this.isSemverVersion(plugin.version)) {
            throw new Error(`Invalid semantic version: ${plugin.version}`);
        }
    }

    /**
     * Refuse a plugin object the DECLARED plugin contract refuses (#16049,
     * maintainer ruling 2026-09-06: "the protocol is the baseline; the runtime
     * aligns to it").
     *
     * The check itself — `PluginSchema.safeParse` for validation only, the
     * nine keys it reaches and the `PLUGIN_CONTRACT_VIOLATION` envelope —
     * lives in `plugin-contract.ts`, because since commit 51ae73123 it is ONE statement
     * run by BOTH kernels:
     * `LiteKernel.use()` calls it directly, and `ObjectKernel.use()` reaches
     * it here, through `loadPlugin`. That module's comment is the authority on
     * what is refused; this method adds nothing to it and subtracts nothing.
     *
     * What stays THIS loader's own, and is deliberately not shared: the
     * structural checks one call up ({@link validatePluginStructure} —
     * `name`, `init`, semver) and the version-compatibility check below.
     * The convergence is on the schema, not on the loader.
     *
     * ⭐ Those structural checks no longer DISAGREE with the schema, which for
     * `version` they used to. #16365 gave `PluginSchema.version` the grammar
     * {@link isSemverVersion} implements, character for character, and
     * `plugin-contract.ts` dropped the `version` exclusion it carried while the
     * two spellings differed. Both now judge `version` by the same regex, so
     * this method and the one above it can only agree on that key; the
     * structural checks stay here because they cover `name` and `init` too,
     * which `PluginSchema` does not declare — not because they judge `version`
     * differently. ⚠️ Their ORDER is still observable and still pinned:
     * `validatePluginStructure` runs first, so a malformed `version` on this
     * kernel is refused as `Invalid semantic version`, never as
     * `PLUGIN_CONTRACT_VIOLATION`.
     */
    private validatePluginContract(plugin: PluginMetadata): void {
        assertPluginContract(plugin);
    }

    private checkVersionCompatibility(plugin: PluginMetadata): VersionCompatibility {
        // Basic semantic version compatibility check
        // In a real implementation, this would check against kernel version
        const version = plugin.version;
        
        if (!this.isSemverVersion(version)) {
            return {
                compatible: false,
                pluginVersion: version,
                message: 'Invalid semantic version format',
            };
        }
        
        return {
            compatible: true,
            pluginVersion: version,
        };
    }

    /**
     * Is `version` a valid SemVer 2.0.0 string — `major.minor.patch` with an
     * optional `-prerelease` and an optional `+build` suffix?
     *
     * ⭐ This IS a SemVer 2.0.0 conformance check, and the name says so
     * truthfully for the first time. It was `isValidSemanticVersion` over a
     * wider grammar, renamed to `isSemverShapedVersion` in #17070 because a
     * predicate named for a standard it did not implement gets misused by the
     * next caller whatever its docblock says; the maintainer's canon ruling then
     * made the grammar match the name instead of the other way round.
     *
     * ⭐ It and `PluginSchema.version` (`@objectstack/spec`,
     * `kernel/plugin.zod.ts`) reference ONE declaration — the exported
     * `SEMVER_2_0_0_VERSION_PATTERN` (`@objectstack/spec/kernel`) — so the
     * convergence #16365 created cannot be undone by editing one side. Each used
     * to spell the grammar out and the two were held equal character for
     * character by hand; `plugin-loader.test.ts` asserts the resulting accept
     * set rather than narrating it.
     *
     * ⚠️ What this stopped accepting, and why it does not reverse #16365. The
     * grammar was a strict superset of the standard, by eight strings:
     *
     * - leading zeroes in the numeric core (§2) — `01.1.1`, `1.01.1`, `1.1.01`
     * - leading-zero / empty prerelease identifiers (§9) — `1.0.0-0123`,
     *   `1.0.0-alpha..1`, `1.0.0-alpha..`, `1.0.0-.`
     * - degenerate build metadata (§10) — `1.0.0+.`
     *
     * Those eight, and nothing else, are refused now; `plugin-loader.test.ts`
     * pins them as refused and pins every valid prerelease and build form as
     * still accepted. #16365's ruling was that nothing which loads today may
     * stop loading, and the canon ruling read that as its subject — no valid
     * prerelease the loader accepts is refused here. The eight have no ordering:
     * `dependency-resolver.ts` can place none of them in a precedence order, so
     * a plugin versioned that way could load and never be compared against its
     * own successor.
     *
     * ⚠️ Shape is still all this decides. For ordering or precedence,
     * `dependency-resolver.ts` parses and COMPARES versions and is the module to
     * extend.
     */
    private isSemverVersion(version: string): boolean {
        return SEMVER_2_0_0_VERSION_PATTERN.test(version);
    }

    private async verifyPluginSignature(plugin: PluginMetadata): Promise<void> {
        if (!plugin.signature) {
            return;
        }

        // [ADR-0025 §3.5 M1] A signature covers the `.osplugin` artifact bytes,
        // and by the time a plugin reaches loadPlugin() it is an in-memory
        // module with none, so the artifact chains cannot run here. The host
        // that verified the artifact runs them — the runtime's boot-time loader
        // for installed plugins (`verifyPluginArtifact` over the kept artifact,
        // against the environment's trusted keys) — and records its verdict
        // against the plugin object (security/plugin-artifact-verdict.ts).
        //
        // This check reads that verdict. A plugin carrying a signature no host
        // verified is REFUSED: a signature string a module declares for itself
        // proves nothing, and passing it as well-formed would let it read as
        // signed. A malformed one is refused by name first. It is a check on
        // what a plugin object carries, not a boundary against code already
        // running in this process, which can record a verdict itself.
        const parsed = parseSignature(plugin.signature);
        if (!parsed) {
            throw new Error(
                `Plugin ${plugin.name} carries a malformed signature (expected ed25519:<keyId>:<base64url>)`,
            );
        }
        const verdict = pluginArtifactVerdict(plugin);
        if (!verdict || verdict.signature !== plugin.signature) {
            throw new Error(
                `Plugin ${plugin.name} carries a signature (keyId=${parsed.keyId}) that no host verified against its artifact. ` +
                'A signature is verified over the .osplugin bytes when the plugin is installed and again at boot ' +
                '(`os plugin install`, then the boot-time loader); a `signature` field alone does not make a plugin signed.',
            );
        }
        this.logger.debug(
            `Plugin ${plugin.name} signature verified by its host (alg=${parsed.alg}, keyId=${parsed.keyId}, ` +
            `artifact sha256=${verdict.artifactSha256})`,
        );
    }

    private async getSingletonService<T>(registration: ServiceRegistration): Promise<T> {
        return await this.getSharedService<T>(registration, {
            instances: this.serviceInstances,
            creating: this.creatingServices,
        });
    }

    private async createTransientService<T>(registration: ServiceRegistration): Promise<T> {
        const instance = await new ServiceCreation(registration).instance(() => this.runFactory(registration));
        this.logger.debug(`Transient service created: ${registration.name}`);
        return instance as T;
    }

    private async getScopedService<T>(registration: ServiceRegistration, scopeId: string): Promise<T> {
        let scope = this.scopedServices.get(scopeId);
        if (!scope) {
            scope = { instances: new Map(), creating: new Map() };
            this.scopedServices.set(scopeId, scope);
        }

        return await this.getSharedService<T>(registration, scope, scopeId);
    }

    /**
     * The one instance in `services`, created on first use. Callers that arrive
     * while the factory runs wait for that run, so they get the same instance.
     */
    private async getSharedService<T>(
        registration: ServiceRegistration,
        services: SharedServices,
        scopeId?: string,
    ): Promise<T> {
        const { name } = registration;
        const existing = services.instances.get(name);
        if (existing) {
            return existing as T;
        }

        let creation = services.creating.get(name);
        if (!creation) {
            creation = new ServiceCreation(registration, scopeId);
            services.creating.set(name, creation);
        }

        return await creation.instance(async () => {
            try {
                const instance = await this.runFactory(registration, scopeId);
                services.instances.set(name, instance);
                this.logger.debug(
                    scopeId === undefined
                        ? `Singleton service created: ${name}`
                        : `Scoped service created: ${name} (scope: ${scopeId})`,
                );
                return instance;
            } finally {
                services.creating.delete(name);
            }
        }) as T;
    }

    private async runFactory(registration: ServiceRegistration, scopeId?: string): Promise<any> {
        if (!this.context) {
            throw new Error(`[PluginLoader] Context not set - cannot create service '${registration.name}'`);
        }

        return await registration.factory(this.context, scopeId);
    }
}
