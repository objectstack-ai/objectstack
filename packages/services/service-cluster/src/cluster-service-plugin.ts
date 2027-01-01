// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import type { Plugin, PluginContext } from '@objectstack/core';
import type { IClusterService } from '@objectstack/spec/contracts';
import type { ClusterCapabilityConfig } from '@objectstack/spec/kernel';
import { defineCluster } from './cluster.js';
import { assertClusterDriverSafeForTopology } from './split-brain-guard.js';
import { declaresMultiReplicaOnRedis } from './multi-replica.js';
import { ClusterMembershipHeartbeat } from './cluster-membership.js';

/**
 * Options for `ClusterServicePlugin`.
 *
 * Pass either a pre-built `cluster` instance (advanced — for tests or
 * custom drivers), or a `config` object that will be passed to
 * `defineCluster()`. If both are omitted, a memory-driver cluster is
 * created with auto-generated nodeId.
 */
export interface ClusterServicePluginOptions {
    /** Pre-built cluster service. Wins over `config` when both provided. */
    cluster?: IClusterService;
    /** Config forwarded to `defineCluster()` when `cluster` is absent. */
    config?: ClusterCapabilityConfig;
    /**
     * Membership heartbeat timing (cloud#3814). Read only under a declared
     * multi-replica deployment on the Redis driver, where each replica beats
     * its `cluster:member:NODE_ID` key every `heartbeatMs` (default 5000) with
     * a TTL of `ttlMs` (default 15000, never below two beats);
     * `readClusterMembers(cluster)` lists the replicas whose key is alive.
     */
    membership?: { heartbeatMs?: number; ttlMs?: number };
}

/**
 * Registers an `IClusterService` under the well-known service name
 * `'cluster'`. Plugins consume it via:
 *
 * ```ts
 * import type { IClusterService } from '@objectstack/spec/contracts';
 * const cluster = ctx.getService<IClusterService>('cluster');
 * await cluster.pubsub.publish('metadata.changed', payload);
 * ```
 *
 * The plugin closes the cluster on kernel shutdown, once the plugins that
 * came after it are destroyed.
 *
 * @example default memory driver
 *   kernel.use(new ClusterServicePlugin());
 *
 * @example explicit config
 *   kernel.use(new ClusterServicePlugin({ config: { driver: 'memory', nodeId: 'web-1' } }));
 */
export class ClusterServicePlugin implements Plugin {
    name = 'com.objectstack.service.cluster';
    /**
     * Services init() registers on every path (ADR-0116, #4131) — lets the
     * kernel name this plugin when a consumer requires one before it inits.
     */
    providesServices = ['cluster'];
    version = '1.0.0';
    type = 'standard' as const;

    private readonly options: ClusterServicePluginOptions;
    private cluster?: IClusterService;
    private owned = false;
    private heartbeat?: ClusterMembershipHeartbeat;
    private logger?: PluginContext['logger'];

    constructor(options: ClusterServicePluginOptions = {}) {
        this.options = options;
    }

    async init(ctx: PluginContext): Promise<void> {
        if (this.options.cluster) {
            this.cluster = this.options.cluster;
            this.owned = false;
        } else {
            this.cluster = defineCluster(this.options.config ?? {});
            this.owned = true;
        }
        // Split-brain guard (ADR-0010): fail fast if a multi-node topology is
        // declared but the resolved driver is in-process. Runs before
        // registration so a misconfiguration never half-wires the service.
        assertClusterDriverSafeForTopology(this.cluster.driver);

        ctx.registerService('cluster', this.cluster);
        ctx.logger.info(
            `ClusterServicePlugin: registered "${this.cluster.driver}" driver (node=${this.cluster.nodeId})`,
        );

        // [cloud#3814 R3] The membership heartbeat runs only under a declared
        // multi-replica deployment on the Redis driver; the single-node path
        // writes nothing. Started at `kernel:ready` and not awaited, so an
        // unreachable store never delays the boot.
        if (declaresMultiReplicaOnRedis(process.env, this.cluster.driver)) {
            const heartbeat = new ClusterMembershipHeartbeat({
                cluster: this.cluster,
                heartbeatMs: this.options.membership?.heartbeatMs,
                ttlMs: this.options.membership?.ttlMs,
                logger: { debug: (message) => ctx.logger.debug(message) },
            });
            this.heartbeat = heartbeat;
            ctx.hook('kernel:ready', async () => {
                heartbeat.start();
            });
        }

        ctx.hook('kernel:shutdown', async () => {
            // Stop beating before the cluster closes, so the last act on the
            // store is deleting this replica's member key.
            await this.heartbeat?.stop();
        });
        this.logger = ctx.logger;
    }

    /**
     * Close the cluster here, not at `kernel:shutdown`: that hook runs before
     * any plugin's `destroy()`, and a plugin may still need its lock to finish
     * in its own (the audit sealer's pass). Plugins are destroyed in reverse
     * order, so every plugin that came after this one has stopped by now. A
     * boot that fails runs no shutdown hook, so the heartbeat is stopped here
     * too; stopping it twice does nothing.
     */
    async destroy(): Promise<void> {
        await this.heartbeat?.stop();
        const cluster = this.owned ? this.cluster : undefined;
        this.cluster = undefined;
        try {
            await cluster?.close();
        } catch (err) {
            this.logger?.error('ClusterServicePlugin: close error', err as Error);
        }
    }
}
