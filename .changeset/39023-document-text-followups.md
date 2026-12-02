---
'@objectstack/core': patch
---

fix(core): a script that reads a document through `@objectstack/core/document-text` exits on its own

Clause-②: no
Metadata-protocol: none

A short-lived process (a CLI command, a batch script) that read a PDF or Word file through `extractFileContent` never exited afterwards: the worker pool piped each worker's stdout to stderr, and a worker stdout the parent reads keeps that worker's message port referenced until the worker exits, which `worker.unref()` does not undo, so the idle worker held the process open. The pool no longer reads the worker's output; the worker entry sends what it would print on stdout to stderr itself, and what a job printed reaches the parent before the job's answer. A server keeps the same workers and reuses them as before, and everything the worker entry and the extraction print still goes to stderr.

Two kinds of worker output now reach the process's stdout instead, because they are printed before the entry can redirect anything, or by an entry that does not:

- **A Node preload's own output.** A worker inherits the process's `-r` / `--import` flags and runs those preloads again before the entry, so a preload that prints on load (for example `node -r dotenv/config`, whose recent versions print a line) prints on stdout each time a worker starts. On a host serving MCP over the stdio transport, stdout is the protocol stream, so that line corrupts it mid-session. Make such a preload write to stderr, or skip its output off the main thread (`isMainThread` from `node:worker_threads`).
- **A worker entry of the host's own.** A host that points the pool at an entry of its own with `configureExtractionWorkerEntry` (rather than the `document-text-worker.js` or `.cjs` file this package ships) makes that entry send its stdout to stderr too.

Two smaller fixes:

- `configureReadFileExtraction(limits)` refuses a bound that is not a positive whole number with a `RangeError` naming it (`limits.maxConcurrent must be a positive whole number; got NaN. …`), as the `OS_MCP_READ_FILE_*` variables already did, and keeps the bounds in force. A `NaN` cap used to switch the cap off without a word.
- Pointing the pool at a worker entry through one copy of the package now makes every copy in the process look for a worker again; a copy that had found none used to keep reading on the request thread although the new entry would start for it.

The shared state's key is now `objectstack.core.documentText.state.v2`, and a test fails when the state shape or the worker protocol changes while the key stays the same.
