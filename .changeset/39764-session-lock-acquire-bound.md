---
'@objectstack/objectql': patch
'@objectstack/plugin-audit': patch
---

fix(objectql): a stalled connection no longer hangs the taking of a database session lock

Clause-②: no
Metadata-protocol: none

The database session lock (the schema-migration lock and the audit seal lock ride on it) already gave a held lock's session `DATABASE_SESSION_LOCK_ANSWER_MS` (10 s) to answer its liveness probe, its unlock and its close. The statements sent to TAKE the lock had no bound, so a connection stalled half-open (no reply and no reset) hung the sealer pass, an `os migrate audit-* --apply` run or a migrator before it held anything, silently and for good.

Each of those statements now gets the same 10 s: the run's marker, the try, the check that the run already holds the lock on that database, and Postgres's `lock_timeout` setting. The blocking wait keeps its own timeout, which the database still decides (`lock_timeout` on Postgres, `GET_LOCK`'s whole seconds on MySQL), and is bounded on top of it by that wait plus 10 s.

A statement the session leaves unanswered is read as "not taken": the session is closed, nothing runs under the lock, and the taker fails with a line naming the stalled connection and the statement, for example `The Postgres session opened to take the lock 'objectstack:audit-seal' stopped answering: the try for the lock had no answer after 10000 ms, ...`. It is never read as free, never as held by another session, and never as the caller's wait refusal. The sealer logs the failed pass at `error` and writes no checkpoint; `os migrate audit-* --apply` and `os migrate apply` print the line and exit non-zero.

A live session answers each statement in milliseconds, so it waits exactly as long as before. Nothing an author can write changes, and no export is added or changed.
