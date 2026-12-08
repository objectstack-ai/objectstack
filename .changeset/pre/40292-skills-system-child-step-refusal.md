---
'@objectstack/skills': patch
---

docs(skills): the automation flow examples teach when a `runAs: 'system'` child started from a subflow or map step is refused

Clause-②: no
Metadata-protocol: none

`skills/objectstack-automation/references/examples-flows.md` recommends the `subflow` route to elevate one write, and did not say when that route is refused. Its `requiredPermissions` note now states the rule: a `runAs: 'system'` child that a `subflow` or `map` step starts is refused `PERMISSION_DENIED`, whatever its `requiredPermissions`, for a run begun for a guest, a run naming no user that the server did not start as the system (a record-change run never is), and an AI service account. The note's list of runs the server starts as the system also names a door the system principal calls. The file stays inside its token budget: the added words are paid for by shorter wording elsewhere in the same file, with no rule, key, refusal code or example removed. One eval case covers the refusal.
