---
'@objectstack/service-cluster-redis': patch
---

fix(service-cluster-redis): a later holder of a lock always has the higher fencing token

Clause-②: no
Metadata-protocol: none

`RedisLock.acquire` took its fencing token before it had the lock. A caller that waited, or whose `SET` was delayed, could get the lock after a later caller and hold the lower token. A resource that rejects lower tokens, as the contract advises, then refused the real holder and accepted a late write of the expired one.

- The token is now taken while the caller holds the lock, and the lock is confirmed before the handle is returned. This holds with a separate `counterClient` too.
- A refused acquire no longer takes a token, so it neither creates a counter nor extends its life.
- An acquire that gets the lock is three round trips instead of two; a refused attempt is one instead of two.
- The caller's TTL starts when the handle is returned. While the token is fetched the lock is held for the TTL or 5 seconds, whichever is longer, so a process that dies in that moment holds a short-lived lock for up to 5 seconds.
- The value of a `lock:` key is now `nodeId:uuid` instead of `nodeId:token`.

During a rolling upgrade, replicas on the older version still take their token first, so the order holds once every replica runs this version.
