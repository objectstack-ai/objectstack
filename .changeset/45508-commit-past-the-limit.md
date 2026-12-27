---
"@objectstack/runtime": patch
---

fix(runtime): an action whose work is being committed when its time limit ends answers with the outcome, not "timed out"

Clause-②: no
Metadata-protocol: none

An action, a hook or a job that does its work in `ctx.api.transaction()` could meet its time limit (`OS_SANDBOX_WALL_CEILING_MS`, 30 seconds unless you set it) while the commit was on its way to the database. The person was told that the action was stopped, and the work was stored. The run now waits for its own commit, for up to 20 seconds past the limit, and answers with success or with the commit's error. If the commit has not answered by then, the message says that the result is not known. After the limit no further platform call of the body is sent, except `ctx.text()` once its commit is answered, and a commit that was not yet sent is rolled back instead.
