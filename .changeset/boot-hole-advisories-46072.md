---
"@objectstack/objectql": patch
---

Clause-②: no
Metadata-protocol: none

perf(objectql): a boot no longer waits for the two advisories that name stored computed and roll-up columns holding NULL

They read one page of each object concerned, one after another, and only end in a log line. They now run after `kernel:bootstrapped` has answered, with the same reads and the same words, and a teardown ends them after the read in flight.
