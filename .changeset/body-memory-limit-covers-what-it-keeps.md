---
'@objectstack/runtime': minor
'@objectstack/spec': minor
'@objectstack/skills': patch
---

fix(runtime)!: a body's memory limit covers all the memory the body keeps

Clause-②: no (narrowing)
Metadata-protocol: semantic
Skills-docs: updated here — skills/objectstack-data/references/data-hooks.md

**BREAKING** for a hook, action or job body that keeps more memory than its limit, 32 MB unless `body.memoryMb` says otherwise. After the upgrade, such a body ends with the error the platform already gives for one value larger than the limit: `InternalError: out of memory`. Under the default, a `ctx.api` call that reads or writes 10,000 records of twenty short fields passes, and one of 15,000 ends. For a batch hook, the default has room for 5,000 such records in `ctx.records`, and a hook that is handed 10,000 ends. That is what the memory limit allows: the time limit is separate, and at its default it may end such a hook earlier.

- **What counts.** Everything the body builds and keeps, and what is handed to it: `ctx.input`, `ctx.previous`, `ctx.records`, `ctx.result` and the answer of every `ctx.api` read. Memory it lets go of is free to use again. A value takes several times the size of its JSON while it crosses into or out of the body, a write's payload included.
- **How the run ends.** Catching the error does not let the body go on: no `ctx` call goes out after it, a transaction the body left open is rolled back, and a hook, an action and a job each answer it as they answer any out-of-memory error. One value larger than the whole limit is still refused on its own, and a body may still catch that.
- **How to find it.** The server log, and for a job its run history, name the script and its limit: `job 'nightly' threw: InternalError: out of memory (its memory limit is 32 MB)`.
- **What to do.** Look at the hooks, actions and jobs that read or write many records in one call. Read a page at a time (`limit`, then the next page), select only the `fields` the body uses, or raise `body.memoryMb`, at most 256. For a batch hook that is handed too many records at once, raise it, or send fewer records in one write. An `expression` body is held to the default and takes no `memoryMb`: write it as a `js` body.

<!-- adr-0087: registered body-memory-limit-covers-what-it-keeps -->
