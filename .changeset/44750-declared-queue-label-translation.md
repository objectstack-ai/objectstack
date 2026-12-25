---
"@objectstack/spec": minor
"@objectstack/lint": minor
"@objectstack/cli": minor
"@objectstack/plugin-approvals": minor
"@object-ui/i18n": minor
"@object-ui/app-shell": minor
---

Clause-②: yes (widening)
Metadata-protocol: added

A translation bundle can now translate a queue the app declares: `queues.NAME.label` and `queues.NAME.description`, beside `positions` and `permissions`. Before, the bundle had no slot for queues, so every reader saw the queue's name in the language the app was written in.

- `@objectstack/spec`: the bundle schema accepts the `queues` group, and `translateQueue` applies it. `GET /meta/queue`, list and item, answers in the reader's language, and so does every queue picker that reads it. A bundle without the group changes nothing. The refusal of `settings` in an app bundle names every group the bundle may carry; it left out `packages`.
- `@objectstack/plugin-approvals`: a request's `pending_approver_origin_labels` names the queue a pending slot came from in the reader's language. When two installed packages declare a queue of that name, or the queue is one an administrator created in Setup, the recorded label is served as before.
- `@objectstack/lint`: the translation walk visits declared queues, and a `queues` key that names no declared queue is reported as `translation-target-unknown`, as a `positions` key is.
- `@objectstack/cli`: `os i18n check` reports a declared queue without a translation. `os i18n extract --no-objects-only` writes its slot.
- `@object-ui/i18n`, `@object-ui/app-shell`: Studio's translation editor lists the package's queues, and the translation preview draws the group.
