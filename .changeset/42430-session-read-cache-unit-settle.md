---
'@objectstack/objectql': patch
'@objectstack/plugin-auth': patch
---

fix(auth): the session read cache holds what a unit of work wrote until that unit ends, committed or rolled back

Clause-②: yes (widening)
Metadata-protocol: none

- **Session read cache** (`@objectstack/plugin-auth`): a write to a session or a user made inside a unit of work keeps that session or user out of the cache until the unit commits or rolls back, however long the unit stays open, and the cache drops it again at that moment; a session or user inserted inside a unit is held the same way. Nothing a unit wrote is kept once the unit is over, and a request made after it reads the store. A write that names a transaction the engine did not open is held for the cache's TTL.
- **`ObjectQL#runWhenOpenUnitSettles(settled, transaction?)`** (`@objectstack/objectql`, new): calls `settled` once the unit of work `transaction` names (while it is open), or else the one open at the call, has ended, with `'committed'` (also at once when no unit is open), `'rolled-back'`, or `'unknown'` for a handle this engine never opened. A unit whose commit throws is reported as rolled back (the commit was not confirmed; read the store again), and on every face (`transaction()` on the engine and on a scoped context, and the `beginTransaction` trio) a rollback is reported once the driver's rollback has returned or thrown. `runAfterOpenUnitsCommit` is unchanged and still reports only a commit.
