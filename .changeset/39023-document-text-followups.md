---
'@objectstack/core': patch
---

fix(core): a script that reads a document through `@objectstack/core/document-text` exits on its own

Clause-②: no
Metadata-protocol: none

A short-lived process (a CLI command, a batch script) that read a PDF or Word file through `extractFileContent` never exited afterwards: the worker pool piped each worker's stdout to stderr, and a worker stdout the parent reads keeps that worker's message port referenced until the worker exits, which `worker.unref()` does not undo, so the idle worker held the process open. The pool no longer reads the worker's output; the worker entry sends what it would print on stdout to stderr itself, and what a job printed reaches the parent before the job's answer. A server sees no change: the same workers are kept and reused, and a worker's output still goes to stderr, never to stdout. A host that points the pool at a worker entry of its own with `configureExtractionWorkerEntry` (rather than the `document-text-worker.js` or `.cjs` file this package ships) makes that entry send its stdout to stderr too.

Two smaller fixes:

- `configureReadFileExtraction(limits)` refuses a bound that is not a positive whole number with a `RangeError` naming it (`limits.maxConcurrent must be a positive whole number; got NaN. …`), as the `OS_MCP_READ_FILE_*` variables already did, and keeps the bounds in force. A `NaN` cap used to switch the cap off without a word.
- Pointing the pool at a worker entry through one copy of the package now makes every copy in the process look for a worker again; a copy that had found none used to keep reading on the request thread although the new entry would start for it.

The shared state's key is now `objectstack.core.documentText.state.v2`, and a test fails when the state shape or the worker protocol changes while the key stays the same.
