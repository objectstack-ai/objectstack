// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [ADR-0126 §4] The cluster half of the activation ledger: a switch thrown on
 * one replica reaches every other replica's in-process projection of
 * `sys_metadata_activation`.
 *
 * Two owners hold such a projection, the automation engine (packaged flows)
 * and the data engine (packaged actions). Each read the ledger once, at boot,
 * so a flow or an action switched off on one replica kept running on the
 * others until they restarted. Both use this one class, for the reason the row
 * contract lives in this package (`metadata-activation-store.ts`): neither
 * owner can import the other, and one ledger gets one mechanism.
 *
 * Lane 7 of `MetadataClusterBridgePlugin` attaches it
 * (`content/docs/kernel/cluster.mdx` §6.2). Three things make a replica read
 * the ledger again, and every one of them runs the owner's `refresh`:
 *
 *  - a peer's message, one network hop after its switch;
 *  - the cluster connection returning after an outage ({@link resync});
 *  - a timer, every {@link METADATA_ACTIVATION_REREAD_MS}, because the bus
 *    delivers at most once. It also covers what the resync cannot: a switch
 *    made by a replica whose own connection is still down when this one's has
 *    already returned.
 *
 * It also reads once on attach: a switch thrown between this replica's boot
 * read and its subscription was announced to nobody here.
 *
 * With no transport attached (one replica, the in-process cluster driver) it
 * does nothing: no message, no timer and no read.
 */

import type { IPubSub } from '@objectstack/spec/contracts';

/** The wire name of an activation switch: lane 7 of `MetadataClusterBridgePlugin`. */
export const METADATA_ACTIVATION_CLUSTER_CHANNEL = 'metadata-activation.changed';

/** How often an attached replica reads the ledger again, whatever the channel said. */
export const METADATA_ACTIVATION_REREAD_MS = 30_000;

/**
 * Payload for {@link METADATA_ACTIVATION_CLUSTER_CHANNEL}. A signal, never
 * content: it names the type whose rows changed, and a receiver reads the
 * shared ledger itself, so a duplicate or re-ordered delivery converges the
 * same.
 */
export interface ClusterMetadataActivationPayload {
    /** Origin nodeId, for loopback suppression. */
    originNode: string;
    /** The ledger's `metadata_type` whose rows changed (`flow`, `action`). */
    metadataType: string;
}

/** What {@link MetadataActivationClusterSync} needs from the projection's owner. */
export interface MetadataActivationClusterSyncOptions {
    /** The ledger's `metadata_type` this projection holds. */
    readonly metadataType: string;
    /**
     * Read the ledger and make the running state agree with it. It must take
     * its turn with the owner's own switches, so a read begun before a local
     * switch is never applied after it. `attached` answers whether the link is
     * still up once the rows are read: rows that arrive after a shutdown began
     * must not start anything.
     */
    readonly refresh: (attached: () => boolean) => Promise<unknown>;
    /** Read at call time: an engine's logger can be replaced after construction. */
    readonly logger: () => MetadataActivationClusterLogger;
}

/** The two levels {@link MetadataActivationClusterSync} writes at. */
export interface MetadataActivationClusterLogger {
    info(message: string, meta?: Record<string, unknown>): void;
    warn(message: string, meta?: Record<string, unknown>): void;
}

const causeOf = (err: unknown): Record<string, unknown> => ({
    error: err instanceof Error ? err.message : String(err),
});

/** One projection's link to its peers on other replicas. */
export class MetadataActivationClusterSync {
    private link: { pubsub: IPubSub; nodeId: string; close: () => void } | undefined;
    /** The read under way; absent while none is. */
    private running: Promise<void> | undefined;
    /** Something asked for a read after the one under way had begun. */
    private again = false;
    /** The last read failed, and that has been said. */
    private failing = false;

    constructor(private readonly options: MetadataActivationClusterSyncOptions) {}

    /**
     * Listen to the peers' switches, and announce this replica's from now on.
     * Attaching the same transport again changes nothing.
     *
     * @returns a disposer that detaches the transport.
     */
    attach(pubsub: IPubSub, nodeId: string): () => void {
        if (this.link?.pubsub !== pubsub || this.link.nodeId !== nodeId) {
            this.detach();
            const unsubscribe = pubsub.subscribe<ClusterMetadataActivationPayload>(
                METADATA_ACTIVATION_CLUSTER_CHANNEL,
                (msg) => {
                    if (msg.payload?.metadataType !== this.options.metadataType) return;
                    // Loopback guard: the switch already moved this replica's projection.
                    if (msg.payload.originNode === nodeId) return;
                    void this.read();
                },
            );
            const timer = setInterval(() => void this.read(), METADATA_ACTIVATION_REREAD_MS);
            // The re-read never keeps a process alive.
            (timer as { unref?: () => void }).unref?.();
            this.link = {
                pubsub,
                nodeId,
                close: () => {
                    clearInterval(timer);
                    unsubscribe();
                },
            };
            void this.read();
        }
        return () => this.detach();
    }

    /** Stop listening, announcing and re-reading. Safe to call more than once. */
    detach(): void {
        const link = this.link;
        this.link = undefined;
        this.again = false;
        link?.close();
    }

    /**
     * The ledger was written on this replica: tell the peers. Called after the
     * durable write. Never awaited and never throws: the switch has landed, and
     * a peer that misses the message reads it at its next re-read.
     */
    announce(): void {
        const link = this.link;
        if (!link) return;
        const { metadataType } = this.options;
        const failed = (err: unknown): void =>
            this.options.logger().warn(
                `[activation] telling the other replicas that a packaged ${metadataType} was switched failed; ` +
                    `each of them applies the switch within ${METADATA_ACTIVATION_REREAD_MS / 1000} s, when it reads the ledger again.`,
                causeOf(err),
            );
        const payload: ClusterMetadataActivationPayload = { originNode: link.nodeId, metadataType };
        try {
            void link.pubsub
                .publish(METADATA_ACTIVATION_CLUSTER_CHANNEL, payload, { partitionKey: `metadata-activation:${metadataType}` })
                .catch(failed);
        } catch (err) {
            failed(err);
        }
    }

    /** The cluster connection returned after an outage: read what a lost message would have told. */
    resync(): Promise<void> {
        return this.read();
    }

    /**
     * Read the ledger again. Requests arriving during a read are answered by
     * one more read after it, because the one under way may have read its rows
     * before their switch was stored. Settles once every read asked for so far
     * is done, and never rejects: a failed read leaves the projection as it
     * was, is said once, and is tried again by the timer.
     */
    private read(): Promise<void> {
        if (!this.link) return Promise.resolve();
        if (this.running) {
            this.again = true;
            return this.running;
        }
        const running = (async () => {
            do {
                this.again = false;
                await this.readOnce();
            } while (this.again);
        })().finally(() => {
            this.running = undefined;
        });
        this.running = running;
        return running;
    }

    private async readOnce(): Promise<void> {
        const { metadataType } = this.options;
        try {
            await this.options.refresh(() => this.link !== undefined);
            if (this.failing) {
                this.failing = false;
                this.options.logger().info(
                    `[activation] the activation ledger is readable again; this replica's packaged ${metadataType} switches agree with it.`,
                );
            }
        } catch (err) {
            if (this.failing) return;
            this.failing = true;
            this.options.logger().warn(
                `[activation] the activation ledger could not be read again, so a packaged ${metadataType} switched on another ` +
                    `replica keeps its old state on this one. It is read again every ${METADATA_ACTIVATION_REREAD_MS / 1000} s.`,
                causeOf(err),
            );
        }
    }
}
