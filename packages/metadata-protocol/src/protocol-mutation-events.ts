// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

// [#25467 E0] Part of the module preamble of `protocol.ts`, moved here verbatim: the metadata
// mutation and publish event contracts, the cluster channel, and the mutation projector.
//
// A MOVE, not a redesign: every declaration below is byte-identical to the text that stood
// above `ObjectStackProtocolImplementation`; only the imports and the export list at the foot
// are new. `protocol.ts` re-exports what it exported.

/**
 * Post-persistence metadata-mutation notification (#2588). Emitted by
 * `saveMetaItem` / `publishMetaItem` / `deleteMetaItem` AFTER the write
 * landed. `type` is the singular metadata type name. Subscribe via
 * {@link ObjectStackProtocolImplementation.onMetadataMutation}.
 */
export interface MetadataMutationEvent {
    type: string;
    name: string;
    /** Resulting lifecycle state of the row the mutation produced. */
    state: 'active' | 'draft' | 'deleted';
    organizationId?: string | null;
    /**
     * [#22877] The bundle member the mutated row belongs to, for a type whose
     * identity is a pair (`'zh-CN'` of an `email_template`) — part of the
     * row's ADDRESS, so a peer converging on this signal re-reads that
     * member's row, not the canonical one. Absent for the canonical member and
     * for every type with no members, as on every by-name door.
     */
    member?: string;
    /**
     * [#32451, ADR-0150 D4] The package the mutated row is bound to — part of
     * the row's ADDRESS, as `member` is, so a peer converging on this signal
     * re-reads THAT package's row of a type stored per `(package, name)`.
     *
     * - a package id: the row is bound to that package;
     * - `null`: the row is known to be bound to NO package (D8). Never sent for
     *   a binding the producer does not know or cannot single out;
     * - absent: the producer does not know the binding — a writer that
     *   predates this field. A receiver judges absence by `=== undefined`, so
     *   a key present with the value `undefined` is absent too.
     *
     * Producers stamp the binding the write resolved, through `boundPackageOf`,
     * never a request's value verbatim.
     *
     * [#31698] The awaited projector's event ({@link MetadataMutationProjector})
     * carries it for `permission` and `flow` alone, the types whose projector
     * (the security catalog's echo, the flow credentials) keeps something per
     * `(package, name)`; every other type's projector event omits it.
     */
    packageId?: string | null;
    /**
     * [#43080] On the awaited projector's `deleted` event of a `flow`: the
     * lifecycle state of the row that was deleted, when it was the draft, so
     * its projector leaves what belongs to the live flow alone. Absent
     * everywhere else, and for a producer that cannot say.
     */
    deletedState?: 'draft';
}

/**
 * [#13331] Cluster channel for post-persistence metadata mutations — the
 * cross-node half of {@link MetadataMutationEvent}.
 *
 * Published by the protocol that performed the write (see
 * `attachMetadataMutationPubSub`) and consumed by every peer replica to
 * CONVERGE its in-memory registry from its OWN `sys_metadata` read. Distinct
 * from `MetadataManager`'s `metadata.changed` channel on purpose: that one
 * replays watch events into the metadata SERVICE's caches, while this one
 * repairs the ObjectQL engine registry behind the data plane — the state the
 * runtime authoring path (`saveMetaItem` → `applyRegistryWriteThrough`)
 * mutates without ever touching the metadata service.
 */
export const METADATA_MUTATION_CLUSTER_CHANNEL = 'metadata.mutated';

/**
 * [#13331] Payload for {@link METADATA_MUTATION_CLUSTER_CHANNEL}.
 *
 * ⭐ A SIGNAL, never trusted content (ruled 2026-09-01): the receiving replica
 * re-reads the row from its own `sys_metadata` and re-runs the registry
 * write-through from that read, so the shared database stays the single
 * source of truth. `event` carries only the row's ADDRESS (type/name/state/
 * org scope, the bundle `member`, and [#32451, ADR-0150 D4] the `packageId`
 * the row is bound to); no body ever rides this channel, which is also what
 * makes at-least-once delivery and duplicates harmless by construction —
 * replaying the same address converges to the same registry state. The
 * package is address, not trust: the peer reads the row at that address and
 * registers the binding of the row it read.
 */
export interface ClusterMetadataMutationPayload {
    /** Origin nodeId — used for loopback suppression. */
    originNode?: string;
    /** The post-persistence mutation notification, address-only. */
    event: MetadataMutationEvent;
}

/**
 * [#10219] A single item reached `active` through the per-item publish door
 * (`publishMetaItem`, i.e. `POST /api/v1/meta/:type/:name/publish`). `type` is
 * the CANONICAL singular metadata type name — the same spelling the promoted
 * row carries — so a subscriber can build the `'{type}/{name}'` entry the
 * `metadata:reloaded` payload's `changed` list is made of.
 *
 * Subscribe via {@link ObjectStackProtocolImplementation.onMetaItemPublished}.
 *
 * ## Why this is NOT the existing {@link MetadataMutationEvent}
 *
 * The per-item publish emits BOTH. The mutation event says "a row changed" and
 * is emitted from `runPublishSideEffects`, the phase-2 helper the BATCH door
 * (`publishPackageDrafts`) runs once per promoted draft as well — so a
 * subscriber that announced a full metadata reload on it would fire N times for
 * one "publish whole app", each announce driving a complete re-sync (schema DDL,
 * connector re-materialization, flow re-bind) for every other item in the same
 * batch. This event is emitted ONLY by the single-item door, which is the one
 * the batch route's own announce does not cover.
 *
 * ## The one other emitter: an active save of a `position`
 *
 * `saveMetaItem` in its default (active) mode emits it too, for the type
 * `position` alone, after the save's projector and mutation event and awaited
 * the same way: a position saved straight to active is live as one promoted
 * here is, and its one boot-cached consumer — plugin-security's `renamedFrom`
 * holder carry — listens only to `metadata:reloaded`. Every other type's active
 * save emits nothing here (its live consumers hear the mutation event). The
 * per-item publish and the batch door never pass through that save, so neither
 * emits twice. Nor do the two bulk package doors that save every copied item
 * through it (`duplicatePackage`, the unmanaged import): one signal per position
 * would be one kernel-wide re-sync per position inside one operation. Nor does
 * the package move-in's save, which runs inside the move's transaction: its
 * route announces the moved positions once, after the commit.
 */
export interface MetaItemPublishedEvent {
    /** Canonical singular metadata type of the promoted item. */
    type: string;
    name: string;
    /** Scope the promotion landed in — `null` is env-wide. */
    organizationId: string | null;
}

/**
 * Awaited per-type mutation projector (ADR-0094). Invoked AFTER a metadata
 * mutation persists — `saveMetaItem` (draft AND active saves),
 * `publishMetaItem`, `deleteMetaItem` — and AWAITED before the write returns,
 * so a data-plane read-model derived from the metadata (e.g. the
 * `datasource` projector's) is already consistent when the caller's next read
 * lands. This is what makes such a read-model a PURE projection: the
 * projector is its only writer, and it runs in the same awaited operation as
 * every metadata write, instead of a fire-and-forget subscriber a new write
 * path might race or forget.
 *
 * Complements (does not replace) {@link MetadataMutationEvent} listeners,
 * which stay fire-and-forget for cache-invalidation consumers.
 *
 * Best-effort: a projector failure is surfaced on the write's response
 * (`projectionApplied: { success:false, error }`) and logged, never thrown —
 * the metadata write itself already succeeded, and boot reconciliation heals
 * the projection on next start.
 *
 * `body` carries the just-persisted item when the mutation has one in hand
 * (save/publish); projectors that need the EFFECTIVE (layered) body should
 * re-read it — a delete, for instance, may reveal the artifact baseline.
 */
export type MetadataMutationProjector = (
    evt: MetadataMutationEvent & { body?: unknown },
) => Promise<void | MutationProjectionReport>;

/**
 * [ADR-0153 D11] What a projector that finished has to tell the writer: a thing
 * it did not do on purpose and why, or what the write changed beyond the item
 * itself. ⛔ Not a failure, which a projector throws.
 */
export interface MutationProjectionReport {
    notice?: string;
}

/** Per-write outcome of the awaited mutation projector (ADR-0094). */
export interface MutationProjectionOutcome {
    success: boolean;
    error?: string;
    /** [ADR-0153 D11] The projector's {@link MutationProjectionReport.notice}, on a success only. */
    notice?: string;
}
