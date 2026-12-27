---
'@objectstack/runtime': patch
---

perf(runtime): a hook, action or job body goes on as soon as its data call answers

Clause-②: no
Metadata-protocol: none

While a body waited for a data call, it slept for up to 8 ms at a time, and an answer that came during a sleep waited for the sleep to run out. The answer now ends the sleep.

On PostgreSQL, a body that updates 500 records one after another took about a quarter less time. On SQLite, where calls answer before the first sleep, nothing changes. A call that never answers is still cut by the same limits, and waiting still leaves the processor free.
