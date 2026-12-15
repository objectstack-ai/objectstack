---
'@objectstack/skills': patch
---

docs(skills): objectstack-automation's `runAs` section states the organization rule for a run a guest's write fires

Clause-②: no
Metadata-protocol: none

`objectstack-automation`'s `SKILL.md`, § Failure routing & `runAs`, gains one bullet for the rule the platform already enforces:

- A `runAs: 'system'` record-change run that a guest's write fires (a public form submission, or a write through an anonymous door) stays in that guest's organization, before and after an approval or screen decision. The decider does not widen that boundary.
- Such a run starts no `runAs: 'system'` child from a `subflow` or `map` step.
- What to write instead: start cross-organization work from a schedule, and declare a child started after the decision `runAs: 'user'`, so it runs as the decider.

The entry does not grow: the bullet is paid for by removing sentences the bundle states elsewhere (the node table's `notify` pointer row and the `script` row's gloss, a clause of § Filter operands, one word of item 3 and the second sentence of item 4 under § Valid-but-silently-wrong, and the closing pointer of § Integrations). No rule is removed. Nothing an author can write changes.
