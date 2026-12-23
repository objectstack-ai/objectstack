---
'@objectstack/service-cluster-redis': patch
'@objectstack/spec': patch
---

fix(service-cluster-redis): the lock's fence counter expires, and starts again above every token it issued

Clause-②: no
Metadata-protocol: none

`RedisLock` numbers the acquisitions of a lock key with a counter in Redis (`{prefix}fence:{key}`) and never set an expiry on it, so every distinct key a deployment ever locked, such as a lease per record, left one Redis key for good.

- The counter now expires one day after the TTL of the key's last acquire, armed in the same round trip that takes the token. An acquire with a shorter TTL never shortens it.
- A counter that has lapsed, or never existed, starts from the Redis server's clock in microseconds instead of from 1. Tokens of a key therefore stay strictly increasing across a lapse. The one exception: the server's clock set back, between the lapse and the next acquire, to before the key's last token was issued.
- A counter already stored without an expiry keeps counting from its value and gains one on the key's next acquire. A counter whose key is never locked again stays; delete such `fence:` keys by hand if they matter. `TTL` answers -1 for them.
- A token is a large number (about 1.8e15) for a key first locked after the upgrade. It was never promised to be small or consecutive; compare tokens by order.
- Taking a token now runs `EXISTS`, `TIME`, `SET`, `INCR`, `PTTL`, `PEXPIRE` and `GET` in one `EVAL` on the counter client. A Redis ACL that lists commands one by one has to allow them. Redis 5 or newer is required.

`LockHandle.fencingToken` in `@objectstack/spec/contracts` states what a token's order means once a counter may lapse. No type changes.
