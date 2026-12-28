---
'@objectstack/runtime': patch
---

perf(runtime): a hook or action body no longer needs a new 16 MB memory for every run

Clause-②: no
Metadata-protocol: none

Every run of a hook or action body took a new 16 MB WebAssembly memory, and about every fifth one made the server collect its whole heap, so a save that runs many bodies became slower as the server's heap grew. A runner now keeps up to four memories and gives a returned one to a later run. In the heap benchmark a small body takes about 2.8 ms whether the server holds 0, 100 or 400 MB more; before, it grew with the heap.

Two bodies that run at the same time never share a memory, as before. Between runs that follow one another, the runtime now does what a new memory did: a returned memory is all zero before it is kept, and the ended run's engine is cut off from it first. A memory that grew, or whose engine failed, is dropped. The rules are in ADR-0102 D2, revised on 2026-12-26.

If your own code builds a `QuickJSScriptRunner`, build one for each kernel: a runner shared by two environments would let a memory pass from one to the other. An idle runner gives its memories up after ten seconds; on Linux a busy one keeps in the machine's memory only what its runs have touched.
