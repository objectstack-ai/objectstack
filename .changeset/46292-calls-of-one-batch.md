---
"@objectstack/core": patch
"@objectstack/metadata-protocol": patch
"@objectstack/rest": patch
---

Clause-②: yes (widening)
Metadata-protocol: none

feat(core): the engine calls of one batch know that they belong together

`@objectstack/core` gains `currentBatch()` and `runAsOneBatch(calls)`. A batch saves its records one after another, each with a call of its own, so a limit that each call keeps for itself, such as the longest wait for a lock, was spent once per record. Code that runs in a write, a hook for example, can now ask `currentBatch()`: it answers the same object for every call of one batch, and `undefined` outside a batch and once it is over.

`batchData`, `updateManyData` and `POST /batch` run their calls this way. Nothing in the platform reads it yet, and no answer changes.
