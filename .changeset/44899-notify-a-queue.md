---
'@objectstack/service-messaging': minor
'@objectstack/service-automation': patch
'@object-ui/app-shell': patch
'@object-ui/i18n': patch
'@objectstack/plugin-audit': patch
---

feat(service-messaging): a notification can be sent to the members of an ownership queue

Clause-②: yes (widening)
Metadata-protocol: added

A `notify` step could not name a queue, so a record parked in one told nobody: its members found new work only by opening the list. Two recipients now reach them:

- `queue:NAME`: the members of that queue, one an app declares or one the organization made in Setup. Studio's recipient picker has a **Work queue** type that lists both.
- `queue_of:OBJECT:ID`: the members of the queue that record sits in, for example `{ dialect: 'cel', source: "'queue_of:crm_case:' + record.id" }`. A record that has an owner sits in no queue, so it names nobody.

Each member gets one message, whichever member row (user, position, team, business unit) makes them one, and only members of the notification's own organization get it. A member row that names no such person (an address, a deleted user) is left out and logged. An empty queue and a name no queue has reach nobody, with a line in the server log, and do not fail the run; a member list that could not be read is logged as a failed read. Without `@objectstack/plugin-sharing` there are no queues, and the log says so. Nothing is sent unless a flow asks for it.

Before, `queue:` and `queue_of:` were no selectors: the text was taken for a user id that no person has. A comment that mentions one still notifies nobody.

For code that calls `emit()`: `callerPackageId` is a new optional member of `EmitInput`, the package a `queue:NAME` is read from when two packages declare a queue of that name. A `notify` step of a packaged flow sends it. `MessagingServiceContext` and `RecipientResolverOptions` take an optional `getOwnershipQueues`.
