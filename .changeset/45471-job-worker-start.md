---
"@objectstack/runtime": patch
---

fix(runtime): a job starts about ten times faster: its thread no longer loads code it does not use

Clause-②: no
Metadata-protocol: none

Each run of a job starts a thread of its own, and that thread loaded `@objectstack/types`, `@objectstack/lint`, `@objectstack/spec` and zod whole for the few functions it calls. The built worker now carries those functions itself and loads only the JavaScript VM. On one machine an empty job went from 526 to 60 ms, and the first thread from 115 to 21 MB. What a job can do, its errors, time limits and transactions are unchanged.
