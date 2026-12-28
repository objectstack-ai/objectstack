---
'@objectstack/driver-turso': patch
'@objectstack/plugin-sharing': patch
---

perf(turso, sharing): a save by a person limited by sharing holds the write lock for fewer round trips

Clause-②: no
Metadata-protocol: none

On a remote Turso database with short transactions, a sales representative's save of a HotCRM quote held the lock for 10 round trips more than an administrator's. Now it is 5 more, for five and for ten lines. Who sees and edits what does not change, and a save that changes a queue or its members is judged by the new state from that write on, as before.

- **Queue membership.** Which queues a person is in is asked in sets: one read each of the activation ledger, the person's positions, roles, teams and business units, however many queues and positions there are. Reads that do not need each other's answers are asked at the same time, on every database.
- **Reads asked for at the same time.** Inside a short transaction they now travel in one request. A read never moves in front of a write that was asked for before it. When the database refuses one of them, each is asked again on its own.
