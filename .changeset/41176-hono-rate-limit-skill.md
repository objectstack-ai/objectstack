---
'@objectstack/skills': patch
---

docs(skills): the objectstack-platform operations reference says a `createHonoApp` host passes its own rate limit

Clause-②: no
Metadata-protocol: none

`createHonoApp` from `@objectstack/hono` takes an optional `rateLimit: { budget }`, in the shape of `server.security.rateLimit`. The stack's `server.security.rateLimit` meters the server the CLI runs (`os dev`, `os serve`, `os start`) and does not reach an app a host builds with `createHonoApp`, so that app is unmetered until the host passes the budget itself. `references/operations.md` § HTTP Layer (Hono) of `objectstack-platform` now says so in one sentence. The CLI-served path is unchanged.

The sentence is paid for in the same file: the "Rule of thumb" line under Verify your work (the skill's entry file already says it and links to that section) and the package name in the HTTP-level tests bullet (the HTTP Layer table names it) are gone. The file is two lines shorter. Nothing in the platform changes.
