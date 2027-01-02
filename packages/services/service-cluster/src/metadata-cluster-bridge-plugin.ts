// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import type { Plugin, PluginContext } from '@objectstack/core';
import type { IClusterService } from '@objectstack/spec/contracts';
import { isInProcessClusterDriver } from './split-brain-guard.js';
import { declaresMultiReplicaOnRedis } from './multi-replica.js';
import { onClusterResync, type ClusterResyncEvent } from './cluster-resync.js';

/**
 * One attached lane's resync seam: the state owner's own "flush or re-read
 * what a lost hint would have told you" entry, called on `cluster.resync`.
 */
interface LaneResync {
    readonly lane: string;
    readonly run: () => unknown;
}

/**
 * The owner's resync seam named `method`, bound to it, or `undefined` when the
 * owner predates the seam (it then converges on its next reload, as before).
 */
function resyncSeamOf(owner: unknown, method: string): (() => unknown) | undefined {
    const fn = (owner as Record<string, unknown> | undefined)?.[method];
    return typeof fn === 'function' ? () => (fn as () => unknown).call(owner) : undefined;
}

/**
 * The two holders of a projection of `sys_metadata_activation`, lane 7: the
 * service each is, and the names of its two seams.
 */
const ACTIVATION_OWNERS = [
    { type: 'flow', service: 'automation', attach: 'attachFlowActivationPubSub', resync: 'resyncFlowActivationPubSub' },
    { type: 'action', service: 'objectql', attach: 'attachActionActivationPubSub', resync: 'resyncActionActivationPubSub' },
] as const;

/**
 * Bridges the cluster pub/sub bus to the metadata state owners so that
 * metadata mutations on one node invalidate registry caches on peer
 * nodes. Implements the "first real consumer" of the cluster API.
 *
 * Implementation detail: this plugin lives in `@objectstack/service-cluster`
 * (not in `@objectstack/metadata` / `@objectstack/metadata-protocol`) to
 * avoid forcing every metadata consumer to pull the cluster service. The
 * state-owner packages only need the `IPubSub` interface, which lives in
 * `@objectstack/spec/contracts`.
 *
 * SEVEN lanes, late-bound independently (lanes 1 to 4, 6 and 7 at `kernel:ready`,
 * lane 5 at `kernel:bootstrapped`), because the state
 * that goes stale lives in different owners (#13331, #13805, #27428,
 * #31597, #38710, #48342):
 *
 *  1. **Metadata service** (`attachClusterPubSub()` — `metadata.changed`):
 *     replays watch events into peer `MetadataManager` caches
 *     (registry/list-cache invalidation, #5109). Only a real manager exposes
 *     the seam; the host-config boot's in-memory core fallback does not, and
 *     the warn below says so.
 *  2. **Metadata protocol** (`attachMetadataMutationPubSub()` —
 *     `metadata.mutated`): fans the protocol's post-persistence mutation
 *     signal out to peers, which re-run the ObjectQL registry write-through
 *     from their OWN `sys_metadata` read. This is the lane behind the data
 *     plane: without it, an object authored at runtime through
 *     `PUT /api/v1/meta/*` answers OBJECT_NOT_FOUND on every replica that
 *     did not perform the write, until restart (#13331 — measured on a
 *     3-replica EE deployment: 200 concurrent creates through the LB gave
 *     67×201 / 133×404). The lanes are independent on purpose: the boot
 *     shape that lacks lane 1 (host-config, fallback metadata slot) is
 *     exactly the shipped EE shape that needs lane 2.
 *  3. **Datasource admin service** (`attachDatasourceMutationPubSub()` —
 *     `datasource.mutated`): fans a datasource create / update / delete out
 *     to peers, which converge their ObjectQL DRIVER registry from their OWN
 *     read of the shared datasource record. Lane 2's family, adopted by the
 *     driver registry (#13805, ruled 2026-09-01 — the same bridge shape, a
 *     symmetric signal, no second propagation mechanism): without it a
 *     `DELETE /api/v1/datasources/:name` recovered `/api/v1/ready` on the
 *     one replica that served it, and every other replica kept the stuck
 *     driver until restart.
 *  4. **Automation service** (`attachConnectorCredentialPubSub()` —
 *     `connector-credential.mutated`): fans a connector credential written or
 *     cleared through `PUT|DELETE /api/v1/automation/connectors/credential-refs/:ref`
 *     out to peers, which reconcile their declarative connector instances
 *     from their OWN read of the shared credential rows. The same family
 *     (#27428, ruled 2026-10-30 — letter A, attached here so the one place
 *     that enumerates cluster lanes stays one place): without it a corrected
 *     credential took effect on the replica that took the request, and an
 *     instance its upstream had refused stayed held on every other replica
 *     until a metadata reload or a restart.
 *  5. **Settings service** (`attachSettingsChangePubSub()` —
 *     `settings.changed`): fans a settings write out to peers, which emit
 *     their own local `settings:changed` so every subscriber (auth posture,
 *     password / session / MFA policy, organization access policy, mail, SMS,
 *     storage, the AI provider) rebuilds from its OWN read of the shared
 *     settings store. The message is an address, never a value. Without it
 *     only the replica that took the write rebuilt, and every peer kept the
 *     old configuration, security posture included, until restart. Unlike
 *     lanes 1 to 4 it attaches only where the deployment DECLARES several
 *     replicas over the Redis driver (`declaresMultiReplicaOnRedis`, cloud#3814
 *     R3), so a single node never sees it.
 *
 *  6. **Knowledge service** (`attachSearchTermChangePubSub()` —
 *     `search-term.changed`): fans a write of the administrator's search words
 *     (`sys_search_term`) out to peers, which drop their cached read of them,
 *     so the next search on every replica cuts its question with the new
 *     words (objectstack#38710). The message is an address, never a value. The
 *     knowledge service also re-reads them after a short time, because this
 *     lane, like every other, delivers at most once.
 *
 *  7. **Activation ledger** (`metadata-activation.changed`): fans a packaged
 *     flow or action switched off or on out to peers, which read the shared
 *     `sys_metadata_activation` rows again. Two owners hold a projection of
 *     that one ledger, so two seams attach to the one channel: the automation
 *     service (`attachFlowActivationPubSub()`) and the data engine
 *     (`attachActionActivationPubSub()`). Without it a flow an administrator
 *     switched off kept running on every other replica until restart
 *     (objectstack#48342). Both owners also re-read on a timer while attached.
 *
 * Activates each lane only when the cluster service and that lane's state
 * owner are present and expose the seam. Late binding is achieved via the
 * `kernel:ready` lifecycle hook.
 *
 * Channels: `metadata.changed` — payload shape defined by
 * `ClusterMetadataChangedPayload` in `@objectstack/metadata`;
 * `metadata.mutated` — payload shape defined by
 * `ClusterMetadataMutationPayload` in `@objectstack/metadata-protocol`;
 * `datasource.mutated` — payload shape defined by
 * `ClusterDatasourceMutationPayload` in `@objectstack/service-datasource`;
 * `connector-credential.mutated` — payload shape defined by
 * `ClusterConnectorCredentialMutationPayload` in `@objectstack/service-automation`;
 * `settings.changed` — payload shape defined by
 * `ClusterSettingsChangePayload` in `@objectstack/service-settings`;
 * `search-term.changed` — payload shape defined by
 * `ClusterSearchTermChangePayload` in `@objectstack/service-knowledge`;
 * `metadata-activation.changed` — payload shape defined by
 * `ClusterMetadataActivationPayload` in `@objectstack/core`.
 *
 * ## Resync after an outage
 *
 * Every lane above is at-most-once: a hint published while the shared store
 * is unreachable is lost. So each lane that attached also registers its
 * owner's resync seam, and on the driver's local `cluster.resync` event
 * (`onClusterResync`, emitted once when the connection returns after an
 * outage) this plugin calls each one, so a write whose hint was lost
 * converges without a restart:
 *
 *  1. metadata service — `resyncClusterPubSub()`;
 *  2. metadata protocol — `resyncMetadataMutationPubSub()` (#31722): one read
 *     of `sys_metadata`'s active rows names every item a lost hint could have
 *     touched, and each is re-converged by the delivered-hint applier, from
 *     the replica's OWN re-read of its row; a read that fails changes nothing;
 *  3. datasource admin service — `resyncDatasourceMutationPubSub()`;
 *  4. automation service — `resyncConnectorCredentialPubSub()`;
 *  5. settings service — `resyncSettingsChangePubSub()`;
 *  6. knowledge service — `resyncSearchTermChangePubSub()`;
 *  7. activation ledger — `resyncFlowActivationPubSub()` on the automation
 *     service and `resyncActionActivationPubSub()` on the data engine.
 *
 * The in-process driver never emits the event, so the single-node path is
 * unchanged.
 *
 * See `content/docs/kernel/cluster.mdx` §6.2.
 */
export class MetadataClusterBridgePlugin implements Plugin {
    name = 'com.objectstack.service.metadata-cluster-bridge';
    version = '1.0.0';
    type = 'standard' as const;

    private detach?: () => void;
    private detachMutation?: () => void;
    private detachDatasource?: () => void;
    private detachConnectorCredential?: () => void;
    private detachSettings?: () => void;
    private detachSearchTerms?: () => void;
    private readonly detachActivations: Array<() => void> = [];
    private detachResync?: () => void;
    private readonly laneResyncs: LaneResync[] = [];

    async init(ctx: PluginContext): Promise<void> {
        ctx.hook('kernel:ready', async () => {
            let cluster: IClusterService | undefined;
            try {
                cluster = ctx.getService<IClusterService>('cluster');
            } catch {
                ctx.logger.debug(
                    'MetadataClusterBridgePlugin: no "cluster" service registered, skipping',
                );
                return;
            }
            this.attachMetadataServiceLane(ctx, cluster);
            this.attachProtocolLane(ctx, cluster);
            this.attachDatasourceLane(ctx, cluster);
            this.attachConnectorCredentialLane(ctx, cluster);
            this.attachSearchTermLane(ctx, cluster);
            for (const owner of ACTIVATION_OWNERS) this.attachActivationLane(ctx, cluster, owner);
            this.subscribeResync(ctx, cluster);
        });

        // Lane 5 binds one phase later: the settings service binds its engine
        // from its own `kernel:ready` hook, and a peer's change delivered
        // before that bind would have every subscriber read the in-memory
        // defaults (`check:settings-bind-window`).
        ctx.hook('kernel:bootstrapped', async () => {
            let cluster: IClusterService | undefined;
            try {
                cluster = ctx.getService<IClusterService>('cluster');
            } catch {
                return;
            }
            this.attachSettingsLane(ctx, cluster);
            this.subscribeResync(ctx, cluster);
        });

        ctx.hook('kernel:shutdown', async () => {
            try {
                this.detach?.();
            } catch (err) {
                ctx.logger.error(
                    'MetadataClusterBridgePlugin: detach error',
                    err as Error,
                );
            }
            this.detach = undefined;
            try {
                this.detachMutation?.();
            } catch (err) {
                ctx.logger.error(
                    'MetadataClusterBridgePlugin: mutation-lane detach error',
                    err as Error,
                );
            }
            this.detachMutation = undefined;
            try {
                this.detachDatasource?.();
            } catch (err) {
                ctx.logger.error(
                    'MetadataClusterBridgePlugin: datasource-lane detach error',
                    err as Error,
                );
            }
            this.detachDatasource = undefined;
            try {
                this.detachConnectorCredential?.();
            } catch (err) {
                ctx.logger.error(
                    'MetadataClusterBridgePlugin: connector-credential-lane detach error',
                    err as Error,
                );
            }
            this.detachConnectorCredential = undefined;
            try {
                this.detachSettings?.();
            } catch (err) {
                ctx.logger.error(
                    'MetadataClusterBridgePlugin: settings-lane detach error',
                    err as Error,
                );
            }
            this.detachSettings = undefined;
            try {
                this.detachSearchTerms?.();
            } catch (err) {
                ctx.logger.error(
                    'MetadataClusterBridgePlugin: search-term-lane detach error',
                    err as Error,
                );
            }
            this.detachSearchTerms = undefined;
            for (const detach of this.detachActivations.splice(0)) {
                try {
                    detach();
                } catch (err) {
                    ctx.logger.error(
                        'MetadataClusterBridgePlugin: activation-lane detach error',
                        err as Error,
                    );
                }
            }
            this.detachResync?.();
            this.detachResync = undefined;
            this.laneResyncs.length = 0;
        });
    }

    /**
     * `cluster.resync`: call every attached lane's resync seam. Each lane is
     * isolated — one owner failing to re-read never stops the others — and a
     * failure is a warning, because that owner keeps serving what it held until
     * its next reload, exactly as it did before the seam existed.
     */
    private async resyncLanes(ctx: PluginContext, event: ClusterResyncEvent): Promise<void> {
        await Promise.all(
            this.laneResyncs.map(async ({ lane, run }) => {
                try {
                    await run();
                } catch (err) {
                    ctx.logger.warn(
                        `MetadataClusterBridgePlugin: ${lane} resync after a ${event.outageMs} ms cluster outage failed; ` +
                            'it converges on its next reload or restart',
                        err as Error,
                    );
                }
            }),
        );
        ctx.logger.info(
            `MetadataClusterBridgePlugin: resynced ${this.laneResyncs.map((l) => l.lane).join(', ')} after a ` +
                `${event.outageMs} ms cluster outage (node=${event.nodeId})`,
        );
    }

    /**
     * Subscribe to `cluster.resync` once, when at least one attached lane has a
     * resync seam. The handler reads the lane list when the event fires, so a
     * lane attached after the subscription is resynced too.
     */
    private subscribeResync(ctx: PluginContext, cluster: IClusterService): void {
        if (this.detachResync || this.laneResyncs.length === 0) return;
        this.detachResync = onClusterResync(cluster, (event) => this.resyncLanes(ctx, event));
    }

    /** Register `owner`'s resync seam `method` for `lane`, when the owner has one. */
    private registerLaneResync(lane: string, owner: unknown, method: string): void {
        const run = resyncSeamOf(owner, method);
        if (run) this.laneResyncs.push({ lane, run });
    }

    /**
     * Lane 1 — the metadata SERVICE's `metadata.changed` bridge.
     *
     * The warn below is a measured fact other cards lean on: it is #13331's
     * original boot symptom and it remains TRUE and VERBATIM on the
     * host-config boot, where the fallback metadata slot has no cluster
     * seam, so metadata-SERVICE cache invalidation stays off there. The
     * data-plane registry gap that warn used to imply is what lane 2 closes.
     *
     * [#14021] Guarded on {@link isInProcessClusterDriver} — the shape
     * `AuthzClusterBridgePlugin` uses and the one lane 2 was born with. A
     * cluster service IS registered — `Runtime` registers the memory driver
     * by default — but it fans out to nobody. Reporting this as "bridged" is
     * the exact misreading the posture statement exists to prevent.
     *
     * The authz bridge's header exempts THIS bridge from having to speak
     * when a cluster service is ABSENT, because a missed `metadata.changed`
     * costs a stale schema and loses no data. That exemption is about
     * SILENCE; it does not licence asserting "bridged" over a bus that
     * crosses no process boundary, which is a false positive rather than a
     * quiet negative. So the in-process arm is stated at `debug`, matching
     * lane 2 — the deliberate level difference between the two bridges
     * (#11968) is not what this card touches.
     *
     * Skipping the attach — rather than attaching and softening the log — is
     * what both in-tree exemplars do, and here it reaches nothing: the only
     * subscriber of `metadata.changed` in the tree is the same
     * `MetadataManager` that publishes it, and its loopback guard drops
     * every message whose `originNode` equals its own node id. On an
     * in-process bus that is every message.
     */
    private attachMetadataServiceLane(ctx: PluginContext, cluster: IClusterService): void {
        let md: unknown;
        try {
            md = ctx.getService<unknown>('metadata');
        } catch {
            ctx.logger.debug(
                'MetadataClusterBridgePlugin: no "metadata" service registered, skipping',
            );
            return;
        }

        const attach = (md as { attachClusterPubSub?: unknown })
            .attachClusterPubSub;
        if (typeof attach !== 'function') {
            ctx.logger.warn(
                'MetadataClusterBridgePlugin: metadata service does not expose attachClusterPubSub(); cross-node cache invalidation disabled',
            );
            return;
        }

        if (isInProcessClusterDriver(cluster.driver)) {
            ctx.logger.debug(
                `MetadataClusterBridgePlugin: cluster driver "${cluster.driver}" is in-process; metadata.changed fan-out has no peers to reach, skipping`,
            );
            return;
        }

        try {
            this.detach = (attach as (
                pubsub: IClusterService['pubsub'],
                nodeId: string,
            ) => () => void).call(md, cluster.pubsub, cluster.nodeId);
            this.registerLaneResync('metadata.changed', md, 'resyncClusterPubSub');
            ctx.logger.info(
                `MetadataClusterBridgePlugin: bridged metadata.changed → cluster.pubsub (node=${cluster.nodeId})`,
            );
        } catch (err) {
            ctx.logger.error(
                'MetadataClusterBridgePlugin: attach failed',
                err as Error,
            );
        }
    }

    /**
     * Lane 2 — the metadata PROTOCOL's `metadata.mutated` fan-out (#13331).
     *
     * Duck-typed exactly like lane 1 feature-detects `attachClusterPubSub()`:
     * this package must not depend on `@objectstack/metadata-protocol`.
     *
     * Guarded on {@link isInProcessClusterDriver} from birth (the shape
     * `AuthzClusterBridgePlugin` uses): the in-process memory driver fans out
     * to nobody, so "attached" there would be the misreading #14021 records
     * for lane 1's info line — a new lane does not inherit a known defect.
     */
    private attachProtocolLane(ctx: PluginContext, cluster: IClusterService): void {
        let protocol: unknown;
        try {
            protocol = ctx.getService<unknown>('protocol');
        } catch {
            ctx.logger.debug(
                'MetadataClusterBridgePlugin: no "protocol" service registered, skipping mutation fan-out',
            );
            return;
        }

        const attach = (protocol as { attachMetadataMutationPubSub?: unknown })
            .attachMetadataMutationPubSub;
        if (typeof attach !== 'function') {
            ctx.logger.debug(
                'MetadataClusterBridgePlugin: protocol service does not expose attachMetadataMutationPubSub(), skipping mutation fan-out',
            );
            return;
        }

        if (isInProcessClusterDriver(cluster.driver)) {
            ctx.logger.debug(
                `MetadataClusterBridgePlugin: cluster driver "${cluster.driver}" is in-process; mutation fan-out has no peers to reach, skipping`,
            );
            return;
        }

        try {
            this.detachMutation = (attach as (
                pubsub: IClusterService['pubsub'],
                nodeId: string,
            ) => () => void).call(protocol, cluster.pubsub, cluster.nodeId);
            this.registerLaneResync('metadata.mutated', protocol, 'resyncMetadataMutationPubSub');
            ctx.logger.info(
                `MetadataClusterBridgePlugin: bridged metadata.mutated → cluster.pubsub (node=${cluster.nodeId})`,
            );
        } catch (err) {
            ctx.logger.error(
                'MetadataClusterBridgePlugin: mutation-lane attach failed',
                err as Error,
            );
        }
    }

    /**
     * Lane 3 — the datasource ADMIN SERVICE's `datasource.mutated` fan-out
     * (#13805): the driver registry adopting the family lane 2 established.
     *
     * Duck-typed exactly like lanes 1 and 2 feature-detect their seams: this
     * package must not depend on `@objectstack/service-datasource`, and
     * `@objectstack/objectql` — the driver registry's owner — is handed no
     * bus at all; the admin service publishes on the write doors it already
     * owns and converges its pools through the seams it already injects.
     *
     * Guarded on {@link isInProcessClusterDriver} from birth, like lane 2: the
     * in-process memory driver fans out to nobody, and on that driver a single
     * replica's behaviour stays byte-identical to the pre-bridge one.
     */
    private attachDatasourceLane(ctx: PluginContext, cluster: IClusterService): void {
        let admin: unknown;
        try {
            admin = ctx.getService<unknown>('datasource-admin');
        } catch {
            ctx.logger.debug(
                'MetadataClusterBridgePlugin: no "datasource-admin" service registered, skipping datasource fan-out',
            );
            return;
        }

        const attach = (admin as { attachDatasourceMutationPubSub?: unknown })
            .attachDatasourceMutationPubSub;
        if (typeof attach !== 'function') {
            ctx.logger.debug(
                'MetadataClusterBridgePlugin: datasource-admin service does not expose attachDatasourceMutationPubSub(), skipping datasource fan-out',
            );
            return;
        }

        if (isInProcessClusterDriver(cluster.driver)) {
            ctx.logger.debug(
                `MetadataClusterBridgePlugin: cluster driver "${cluster.driver}" is in-process; datasource fan-out has no peers to reach, skipping`,
            );
            return;
        }

        try {
            this.detachDatasource = (attach as (
                pubsub: IClusterService['pubsub'],
                nodeId: string,
            ) => () => void).call(admin, cluster.pubsub, cluster.nodeId);
            this.registerLaneResync('datasource.mutated', admin, 'resyncDatasourceMutationPubSub');
            ctx.logger.info(
                `MetadataClusterBridgePlugin: bridged datasource.mutated → cluster.pubsub (node=${cluster.nodeId})`,
            );
        } catch (err) {
            ctx.logger.error(
                'MetadataClusterBridgePlugin: datasource-lane attach failed',
                err as Error,
            );
        }
    }

    /**
     * Lane 4 — the automation service's `connector-credential.mutated`
     * fan-out (#27428): the connector credential door adopting the family
     * lanes 2 and 3 established.
     *
     * Duck-typed exactly like lanes 1 to 3 feature-detect their seams: this
     * package must not depend on `@objectstack/service-automation`. The
     * automation service publishes on the credential door it already owns and
     * converges through the reconcile it already runs.
     *
     * Guarded on {@link isInProcessClusterDriver} from birth, like lanes 2 and
     * 3: the in-process memory driver fans out to nobody, and on that driver a
     * single replica's behaviour stays byte-identical to the pre-bridge one.
     */
    private attachConnectorCredentialLane(ctx: PluginContext, cluster: IClusterService): void {
        let automation: unknown;
        try {
            automation = ctx.getService<unknown>('automation');
        } catch {
            ctx.logger.debug(
                'MetadataClusterBridgePlugin: no "automation" service registered, skipping connector-credential fan-out',
            );
            return;
        }

        const attach = (automation as { attachConnectorCredentialPubSub?: unknown })
            .attachConnectorCredentialPubSub;
        if (typeof attach !== 'function') {
            ctx.logger.debug(
                'MetadataClusterBridgePlugin: automation service does not expose attachConnectorCredentialPubSub(), skipping connector-credential fan-out',
            );
            return;
        }

        if (isInProcessClusterDriver(cluster.driver)) {
            ctx.logger.debug(
                `MetadataClusterBridgePlugin: cluster driver "${cluster.driver}" is in-process; connector-credential fan-out has no peers to reach, skipping`,
            );
            return;
        }

        try {
            this.detachConnectorCredential = (attach as (
                pubsub: IClusterService['pubsub'],
                nodeId: string,
            ) => () => void).call(automation, cluster.pubsub, cluster.nodeId);
            this.registerLaneResync('connector-credential.mutated', automation, 'resyncConnectorCredentialPubSub');
            ctx.logger.info(
                `MetadataClusterBridgePlugin: bridged connector-credential.mutated → cluster.pubsub (node=${cluster.nodeId})`,
            );
        } catch (err) {
            ctx.logger.error(
                'MetadataClusterBridgePlugin: connector-credential-lane attach failed',
                err as Error,
            );
        }
    }

    /**
     * Lane 5 — the settings service's `settings.changed` fan-out (#31597): the
     * settings store adopting the family lanes 2 to 4 established.
     *
     * Attached at `kernel:bootstrapped`, after the settings service has bound
     * its engine at `kernel:ready`, so no peer change reaches a subscriber that
     * would read the pre-bind in-memory defaults.
     *
     * Duck-typed exactly like lanes 1 to 4 feature-detect their seams: this
     * package must not depend on `@objectstack/service-settings`. The settings
     * service publishes on the write door it already owns, and a peer emits
     * its own local `settings:changed`, so every subscriber re-reads the
     * shared store; a received change is never published again.
     *
     * Guarded on the declared multi-replica switch over Redis
     * ({@link declaresMultiReplicaOnRedis}, cloud#3814 R3) rather than on the
     * in-process driver alone: the single-node default emits exactly what it
     * emitted before, and the split-brain guard is untouched (a declaration
     * over the in-process driver still refuses the boot before this runs).
     */
    private attachSettingsLane(ctx: PluginContext, cluster: IClusterService): void {
        let settings: unknown;
        try {
            settings = ctx.getService<unknown>('settings');
        } catch {
            ctx.logger.debug(
                'MetadataClusterBridgePlugin: no "settings" service registered, skipping settings fan-out',
            );
            return;
        }

        const attach = (settings as { attachSettingsChangePubSub?: unknown })
            .attachSettingsChangePubSub;
        if (typeof attach !== 'function') {
            ctx.logger.debug(
                'MetadataClusterBridgePlugin: settings service does not expose attachSettingsChangePubSub(), skipping settings fan-out',
            );
            return;
        }

        if (!declaresMultiReplicaOnRedis(process.env, cluster.driver)) {
            ctx.logger.debug(
                `MetadataClusterBridgePlugin: no multi-replica deployment declared over the redis cluster driver (driver "${cluster.driver}"); settings fan-out skipped`,
            );
            return;
        }

        try {
            this.detachSettings = (attach as (
                pubsub: IClusterService['pubsub'],
                nodeId: string,
            ) => () => void).call(settings, cluster.pubsub, cluster.nodeId);
            this.registerLaneResync('settings.changed', settings, 'resyncSettingsChangePubSub');
            ctx.logger.info(
                `MetadataClusterBridgePlugin: bridged settings.changed → cluster.pubsub (node=${cluster.nodeId})`,
            );
        } catch (err) {
            ctx.logger.error(
                'MetadataClusterBridgePlugin: settings-lane attach failed',
                err as Error,
            );
        }
    }
    /**
     * Lane 6 — the knowledge service's `search-term.changed` fan-out
     * (objectstack#38710): the administrator's search words adopting the
     * family lanes 2 to 5 established.
     *
     * Duck-typed exactly like lanes 1 to 5 feature-detect their seams: this
     * package must not depend on `@objectstack/service-knowledge`. Guarded on
     * {@link isInProcessClusterDriver} like lanes 2 to 4: the in-process memory
     * driver fans out to nobody, and a single replica drops its own cache at
     * the write.
     */
    private attachSearchTermLane(ctx: PluginContext, cluster: IClusterService): void {
        let knowledge: unknown;
        try {
            knowledge = ctx.getService<unknown>('knowledge');
        } catch {
            ctx.logger.debug(
                'MetadataClusterBridgePlugin: no "knowledge" service registered, skipping search-term fan-out',
            );
            return;
        }

        const attach = (knowledge as { attachSearchTermChangePubSub?: unknown })
            .attachSearchTermChangePubSub;
        if (typeof attach !== 'function') {
            ctx.logger.debug(
                'MetadataClusterBridgePlugin: knowledge service does not expose attachSearchTermChangePubSub(), skipping search-term fan-out',
            );
            return;
        }

        if (isInProcessClusterDriver(cluster.driver)) {
            ctx.logger.debug(
                `MetadataClusterBridgePlugin: cluster driver "${cluster.driver}" is in-process; search-term fan-out has no peers to reach, skipping`,
            );
            return;
        }

        try {
            this.detachSearchTerms = (attach as (
                pubsub: IClusterService['pubsub'],
                nodeId: string,
            ) => () => void).call(knowledge, cluster.pubsub, cluster.nodeId);
            this.registerLaneResync('search-term.changed', knowledge, 'resyncSearchTermChangePubSub');
            ctx.logger.info(
                `MetadataClusterBridgePlugin: bridged search-term.changed → cluster.pubsub (node=${cluster.nodeId})`,
            );
        } catch (err) {
            ctx.logger.error(
                'MetadataClusterBridgePlugin: search-term-lane attach failed',
                err as Error,
            );
        }
    }
    /**
     * Lane 7 — the activation ledger's `metadata-activation.changed` fan-out
     * (objectstack#48342), once per projection of it ({@link ACTIVATION_OWNERS}).
     *
     * Duck-typed exactly like lanes 1 to 6 feature-detect their seams: this
     * package must not depend on `@objectstack/service-automation` or
     * `@objectstack/objectql`. Guarded on {@link isInProcessClusterDriver}
     * like lanes 2 to 4 and 6: a single replica's own switch already moved its
     * projection, and it gets no timer either.
     */
    private attachActivationLane(
        ctx: PluginContext,
        cluster: IClusterService,
        owner: (typeof ACTIVATION_OWNERS)[number],
    ): void {
        let service: unknown;
        try {
            service = ctx.getService<unknown>(owner.service);
        } catch {
            ctx.logger.debug(
                `MetadataClusterBridgePlugin: no "${owner.service}" service registered, skipping ${owner.type}-activation fan-out`,
            );
            return;
        }

        const attach = (service as Record<string, unknown> | undefined)?.[owner.attach];
        if (typeof attach !== 'function') {
            ctx.logger.debug(
                `MetadataClusterBridgePlugin: ${owner.service} service does not expose ${owner.attach}(), skipping ${owner.type}-activation fan-out`,
            );
            return;
        }

        if (isInProcessClusterDriver(cluster.driver)) {
            ctx.logger.debug(
                `MetadataClusterBridgePlugin: cluster driver "${cluster.driver}" is in-process; ${owner.type}-activation fan-out has no peers to reach, skipping`,
            );
            return;
        }

        try {
            this.detachActivations.push((attach as (
                pubsub: IClusterService['pubsub'],
                nodeId: string,
            ) => () => void).call(service, cluster.pubsub, cluster.nodeId));
            this.registerLaneResync(`metadata-activation.changed (${owner.type})`, service, owner.resync);
            ctx.logger.info(
                `MetadataClusterBridgePlugin: bridged metadata-activation.changed (${owner.type}) → cluster.pubsub (node=${cluster.nodeId})`,
            );
        } catch (err) {
            ctx.logger.error(
                `MetadataClusterBridgePlugin: ${owner.type}-activation-lane attach failed`,
                err as Error,
            );
        }
    }
}
