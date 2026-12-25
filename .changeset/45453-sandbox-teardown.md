---
'@objectstack/runtime': patch
---

fix(runtime): a job, hook or action that keeps many objects is no longer reported as failed after it has done its work

Clause-②: no
Metadata-protocol: none

A body that waited for something once and then built well over 100,000 objects did all of its work, and was then reported as failed with `Aborted(Assertion failed: list_empty(&rt->gc_obj_list) …)`. A job was `failed` in `sys_job_run` with its rows written, an action answered a fault, and a body that threw lost its own error to that message.

The message came from freeing the script engine at the end of the run. The runner no longer frees it piece by piece: each run has a WebAssembly module of its own, and the engine's memory goes with it. What a body answered, or threw, is what is reported. Nothing in an app needs to change.

An answer that comes after a run has ended is dropped: the call a body did not wait for goes on, and what it wrote is stored.
