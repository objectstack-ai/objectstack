---
'@objectstack/metadata-protocol': patch
'@objectstack/rest': patch
---

fix(metadata-protocol,rest)!: `updateMany` and `deleteMany` refuse an `atomic` written where nothing reads it

Clause-②: no (narrowing)
Metadata-protocol: none

<!-- adr-0087: not-required (already-registered rest-server-config-dead-keys-retired) that entry prescribes the one place a per-object batch names its atomicity, the per-request `options.atomic`; this change refuses the same key written elsewhere and asks for no other rewrite, and no key of any schema is added, removed or renamed -->

**BREAKING** `POST /data/:object/updateMany` and `POST /data/:object/deleteMany` answer `400 INVALID_REQUEST`, and change nothing, when `atomic` is beside `records` or `ids`, or on an `updateMany` row, instead of inside `options`. The key was dropped without a word there: a caller who asked for all or nothing got a best-effort run, and a bad second row left the first one updated or deleted. The message names the place it was found in and what to do with it, as `/batch` already does. A stray `atomic` beside an `options.atomic` is refused too. No switch restores the old behaviour.

**FROM → TO.** `{ "atomic": true, "ids": [ … ] }` → `{ "ids": [ … ], "options": { "atomic": true } }`, and the same with `records`. Fix: move `atomic` into `options`; when `options.atomic` is already there, delete the stray one.

Unchanged: `options.atomic` itself; a stray `atomic: false` on a request that is not atomic, which names the run the door makes anyway; a row's `atomic` on an object that declares a field of that name; and any other key the request does not declare, which is still dropped. The client's `updateMany` and `deleteMany` send `atomic` inside `options` and need no change.
