---
'@objectstack/service-cluster': patch
---

feat(service-cluster): `holdLease`, a bound that holds across replicas on the cluster lock

Clause-②: yes (widening: new exports `holdLease`, `leaseSlotKey`, `HeldLease`, `HoldLeaseOptions`, and `runLeaseContract` / `LeaseReplicas` on `@objectstack/service-cluster/testing`)
Metadata-protocol: none

A host that bounds work in process memory ("2 at a time per environment", "1 per agent", "100 an hour") keeps one bound per process, so under several replicas the bounds add up. `holdLease(cluster.lock, key, { slots, ttlMs })` holds one of `slots` leases of `key` on the cluster lock every replica shares:

- `slots: N` admits N holders of a key at once (slot `i` is the lock key `key#i`; one slot is the key itself).
- The lease is renewed every `ttlMs / 3` until released, so work longer than the TTL keeps its slot; a holder that dies stops renewing and its slot frees itself on the TTL.
- The lease keeps its own deadline on a monotonic clock: the send time of the last acquire or renewal the store confirmed, plus `ttlMs`. When it passes with no renewal confirmed (the store does not answer, or a renewal hangs), or a renewal is answered "not held", the lease is lost: `isHeld()` turns `false` and `onLost` is called once. A renewal that fails before the deadline is retried at the next beat (`onRenewError`). A throw from either callback is swallowed and never stops renewal. Read `isHeld()` before each step the bound protects.
- A key ending in `#` and digits (the spelling of another key's slot) is refused with a `TypeError`, so a key ends in a fixed segment, never in a raw record id; `ttlMs` above 2^31 - 1 ms is refused with a `RangeError`.
- `waitMs` polls for a slot; by default every slot is asked once and a full key answers `null`. An unreachable store rejects.

`content/docs/kernel/cluster.mdx` §7.5 maps each kind of bound to a lease: concurrency per scope, one pending item per record, and a rolling count read and written under one lease. A driver certifies the behaviour across two lock instances over one store with `runLeaseContract`; the memory and Redis drivers run it.

Nothing existing changes.
