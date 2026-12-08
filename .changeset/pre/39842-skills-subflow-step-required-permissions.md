---
'@objectstack/skills': patch
---

docs(skills): the automation flow examples teach that a subflow or map step checks the child flow's requiredPermissions

Clause-②: no
Metadata-protocol: none

`skills/objectstack-automation/references/examples-flows.md` said a `subflow` node is not an entrance for `requiredPermissions`, which stopped being true when a child flow's start began to admit the acting user. The note now states the rule: a `subflow` or `map` step asks the child's `requiredPermissions` of the user the run acts for, whatever the parent's `runAs`; a miss fails the step, which a `fault` edge can route, and the child never starts; a run that names no user holds no capability unless the server started it as the system, which a record-change run never is. The file stays inside its token budget: the added lines are paid for by shorter wording elsewhere in the same file, with no rule removed.
