---
'@objectstack/core': patch
'@objectstack/driver-sql': patch
---

perf(driver-sql): a request that is under way gets a database connection before one that came later (#45653)

Clause-②: yes (widening)
Metadata-protocol: none

Every statement outside a transaction asks the pool for a connection of its own, and a waiting statement went to the end of the line behind every request that had come since. An action that makes ten reads one after another waited ten times, so with many people at once a button took far longer than a save.

A waiting statement now stands in the line by the time its request arrived. A request waits once, near its start.

- **A long request does not go first for ever.** A request keeps its place until it has held connections for 5 seconds in all. After that each of its statements counts from the moment it asks, as before. An import of many rows beside many people therefore takes longer than it did.
- **Work outside a request** (jobs, the outbox, the start of the server) counts each statement from the moment it asks, as before.
- **SQLite, and a pool of one connection,** keep the order they had. So does a pool the host passes to knex that is not a tarn pool.

Nothing has to be configured. `@objectstack/core` exports `currentInboundRequest()`, which answers the request the running code belongs to and when it arrived, or `undefined` outside one. A host with a transport of its own that does not run requests inside `withRequestGrantRows` keeps the order it had.
