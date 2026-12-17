// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * @objectstack/service-cluster
 *
 * Pluggable cluster primitives (PubSub / Lock / KV / Counter) for
 * ObjectStack. The default `memory` driver is exported here and is the
 * only driver needed for single-process runtimes.
 *
 * A remote driver is required only when running multiple processes that
 * must share these primitives. Remote drivers ship as sibling packages
 * and register via `registerClusterDriver()`; `@objectstack/service-cluster-redis`
 * is the reference remote driver. (Postgres/NATS drivers are not built —
 * add one on demand against the same SPI.)
 *
 * NOTE: the `memory` driver is per-process. Running multiple replicas on
 * the memory driver silently splits state (each process holds its own
 * locks/counters; pub/sub does not fan out across processes). Use a
 * remote driver for any multi-replica deployment.
 *
 * See `content/docs/kernel/cluster.mdx` for the protocol.
 */

export {
    defineCluster,
    registerClusterDriver,
    listClusterDrivers,
    ComposedClusterService,
    type ClusterDriverFactory,
    type DriverFactoryConfig,
} from './cluster.js';

export { MemoryPubSub, type MemoryPubSubOptions } from './memory/pubsub.js';
export { MemoryLock, type MemoryLockOptions } from './memory/lock.js';
export { MemoryKV, VersionMismatchError } from './memory/kv.js';
export { MemoryCounter } from './memory/counter.js';

// A bound that holds across replicas: N slots of one key on the cluster lock,
// renewed while held and freed on the TTL when its holder dies (cluster.mdx §7.5).
export {
    holdLease,
    leaseSlotKey,
    type HeldLease,
    type HoldLeaseOptions,
} from './lease.js';

export {
    ClusterServicePlugin,
    type ClusterServicePluginOptions,
} from './cluster-service-plugin.js';

export {
    assertClusterDriverSafeForTopology,
    declaresMultiNode,
    isInProcessClusterDriver,
    type SplitBrainGuardEnv,
} from './split-brain-guard.js';

// [cloud#3814 R2/R3] Declared multi-replica over the Redis cluster driver: the
// one switch every multi-replica behaviour keys on, and the code a door answers
// when it refuses a package change under it.
export {
    MULTI_REPLICA_CLUSTER_DRIVER,
    MULTI_REPLICA_PACKAGE_CHANGE_REFUSED,
    declaresMultiReplicaOnRedis,
    composedClusterDriver,
} from './multi-replica.js';

export {
    offerClusterDriverConnection,
    readClusterDriverConnection,
    type ClusterDriverConnection,
} from './driver-connection.js';

// [#31601] An ACTIVE probe of the shared store (a bounded PING), for /ready.
// `readClusterDriverHealth()` below is the PASSIVE reading of the same
// driver's connection state; the two answer different questions.
export {
    probeClusterDriverHealth,
    DEFAULT_CLUSTER_PROBE_TIMEOUT_MS,
    type ClusterDriverHealth,
    type ClusterDriverUnreachableReason,
    type ProbeClusterDriverHealthOptions,
} from './driver-health.js';

// A remote driver's connection health and the local `cluster.resync` event it
// emits when its connection returns after an outage: caches holding
// cross-node state subscribe with `onClusterResync()` and re-read on it.
export {
    CLUSTER_RESYNC_EVENT,
    ClusterDriverLiveness,
    offerClusterDriverLiveness,
    onClusterResync,
    readClusterDriverHealth,
    watchClusterDriverConnection,
    describeConnectionError,
    redactCredentials,
    type ClusterResyncEvent,
    type ClusterResyncHandler,
    type ClusterDriverLivenessHealth,
    type ClusterDriverLivenessLogger,
    type ClusterDriverLivenessOptions,
} from './cluster-resync.js';

// [cloud#3814] Cluster membership: under a declared multi-replica deployment on
// Redis each replica beats a TTL key; `readClusterMembers()` lists the live ones,
// and answers a degraded reading (never a throw) while the store is unreachable.
export {
    readClusterMembers,
    type ClusterMember,
    type ClusterMembership,
} from './cluster-membership.js';

export { MetadataClusterBridgePlugin } from './metadata-cluster-bridge-plugin.js';

// [#11968] The `authz.invalidated` bridge + the non-optional boot-time posture
// statement (#11633 §3, ruled 2026-08-25). Registered by `@objectstack/runtime`
// in the default composition; inert until a grants cache is enabled.
export { AuthzClusterBridgePlugin } from './authz-cluster-bridge-plugin.js';

// Re-export contracts for convenience.
export type {
    IClusterService,
    IPubSub,
    PubSubMessage,
    PubSubHandler,
    PublishOptions,
    SubscribeOptions,
    Unsubscribe,
    ILock,
    LockHandle,
    LockAcquireOptions,
    IKV,
    KVEntry,
    KVSetOptions,
    ICounter,
    CounterIncrOptions,
    ClusterCallContext,
} from '@objectstack/spec/contracts';

export {
    registerMultiNodeGate,
    checkMultiNodeAllowed,
    hasMultiNodeGate,
    MULTI_NODE_NO_GATE_REASON,
    __resetMultiNodeGate,
    type MultiNodeGate,
    type MultiNodeVerdict,
    type ResolvedMultiNodeVerdict,
} from './multi-node-gate.js';

// [#13537] Route-independent gate mounting: a boot surface hands its
// host-anchored importer over so the distribution's gate is mounted on EVERY
// boot route, not only where one app config file executes.
export {
    mountMultiNodeGateFromHost,
    MULTI_NODE_GATE_CARRIER_PACKAGES,
    type MultiNodeGateMountAttempt,
    type MultiNodeGateMountReading,
} from './multi-node-gate-mount.js';
