---
"@objectstack/runtime": patch
---

fix(runtime): a job body that computes no longer stops the server from answering

Clause-②: no
Metadata-protocol: none

The sandbox runs on the thread that calls it, so while a packaged job computed, the server answered nobody: 35 seconds of computing was 35 seconds without a request served, and a health check could time out. A job body now runs on a worker thread of its own, started for the run and ended with it. Hooks and actions run where they did.

- What the body can call, its limits and its errors are unchanged. `ctx.api`, transactions, `ctx.log`, `ctx.email` and `ctx.activity` are still served by the server's own thread, and waiting for them is still not charged to the job's `timeoutMs`.
- Starting the worker adds under half a second to a run, on another CPU core, and memory while it lasts.
- A worker that ends early (out of memory, for example) fails the run and rolls back a transaction it left open. The body is not started a second time.
- A host that bundles `@objectstack/runtime` into one file ships `dist/quickjs-job-worker.js` (or `.cjs`) beside its bundle, under the bundle's own file extension. Without it a job body runs on the server's thread as before, and one warning per server says so.
