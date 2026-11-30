---
'@objectstack/service-knowledge': patch
---

Clause-②: no
Metadata-protocol: none

A record-sync message now completes as `covered` only when the complete build that covers it began at least 30 s (the queue adapter's default message lease) after the message was published, up from 5 s. The margin guards a sync still in flight as well as clock skew: a sync that re-read a record before a later write, and whose store write landed after the build's walk, could leave the older document in the index while the later write's message was answered `covered`. A message inside the margin is synced as usual, which is the only cost. A sync in flight for longer than the margin stays uncovered until the next build that purges.
