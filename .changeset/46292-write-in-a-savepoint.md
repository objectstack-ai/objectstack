---
"@objectstack/spec": patch
"@objectstack/objectql": patch
---

Clause-②: yes (widening)
Metadata-protocol: none

feat(objectql): a hook can have its write undone alone inside a transaction that is already open

`requireTransaction` of `engine.registerHook` takes a second value, `'savepoint'`. With no transaction open it does what `true` does. Inside an open one, the write and all its hooks run in one savepoint: when any part of them fails, all of it is undone, also when the caller catches the error and commits. Until now such a caller stored the record without the work of the hook that had failed.

- Work the write left for the commit is dropped with it: `async` hooks, flows and signals to a dispatcher. Its audit and activity rows are undone too. What the caller's other writes left still runs after the commit.
- It works for an insert, an update and a delete, on the transaction the write really uses, also one that the engine did not open.
- The question is asked again when the write starts, so a transaction that a middleware opened in between gets a savepoint too.
- `updateEach` runs in one savepoint as a whole, so one refused entry undoes every entry of the call. With no transaction open it answers as before, but for one thing: when it has opened one, a middleware that catches the error of an entry's own work no longer makes the call store the others. The call throws that error at its end.
- In a batch that recomputes each roll-up once (`deferSummaryRecompute`), such writes still share the one recompute, and an undone write takes no total of another write with it.
- On a transaction that takes no savepoint, the in-memory driver's or MongoDB's, the write is refused with `ERR_TRANSACTION_UNSUPPORTED` before anything is written.
- Any other value of `requireTransaction` is refused at registration.
- A new option beside `'savepoint'`, `transactionFields`, narrows an update hook to the updates whose data carries one of the fields it names. Every other update opens nothing for the hook, which still runs on it. An update to which another code hook or a middleware adds such a field, with no transaction of its own around it, is refused with `ERR_TRANSACTION_UNSUPPORTED` and leaves the record unchanged.

No hook of the platform asks with it yet, and `true` does what it did.
