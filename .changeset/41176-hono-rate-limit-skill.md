---
'@objectstack/skills': patch
---

docs(skills): the objectstack-platform operations reference says a `createHonoApp` host passes its own rate limit

Clause-②: no
Metadata-protocol: none

`createHonoApp` from `@objectstack/hono` takes an optional `rateLimit: { budget }`, in the shape of `server.security.rateLimit`: `{ enabled, windowMs, maxRequests }`. `budget.enabled: true` arms it; without it nothing is installed and nothing is logged. The stack's `server.security.rateLimit` meters the server the CLI runs (`os dev`, `os serve`, `os start`) and does not reach an app a host builds with `createHonoApp`, so that app is unmetered until the host passes the budget itself. `references/operations.md` § HTTP Layer (Hono) of `objectstack-platform` now says so in one sentence, with the budget spelled armed. The CLI-served path is unchanged.

The sentence is paid for in the same file. Four restatements are gone: the "Rule of thumb" line under Verify your work (the skill's entry file already says it and links to that section), the package name in the HTTP-level tests bullet (the HTTP Layer table names it), the lead-in above the port-conflict table (the table says what each mode does) and the SQL driver's package name under Wiring a driver yourself (the driver table above it names it). The file is four lines shorter and its token count is unchanged. Nothing in the platform changes.
