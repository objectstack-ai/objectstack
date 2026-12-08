---
'@objectstack/plugin-sharing': patch
---

perf(plugin-sharing): `objectsUsingQueues` reads the organization's queue assignment rules beside the "is a record sitting in a queue" reads, one store round fewer on `/auth/me/permissions` for an organization that has a queue

Clause-②: no
Metadata-protocol: none

- `/auth/me/permissions` carries `objectsUsingQueues`, and the console's first screen waits on that body. The
  organization's `sys_assignment_rule` read used to be a store round of its own ahead of the first batch of sitting
  reads; it now runs beside them. Measured on a real kernel with an organization holding a queue and 20 app objects
  carrying the queue column, at 50 ms per store call: 432 ms before, 383 ms after.
- The answer is the same set. A declared rule still exempts its object from a sitting read; an object routed only by an
  organization's own rule row is now also read once (`limit 1`), which changes nothing in the union. The sitting reads
  keep their bound of 8 at a time. An organization with no queue is unchanged: it reads `sys_queue` only.
