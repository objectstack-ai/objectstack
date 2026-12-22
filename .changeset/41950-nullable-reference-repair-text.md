---
'@objectstack/lint': patch
'@objectstack/spec': patch
---

fix(lint): the nullable-reference refusal says which repair keeps today's behaviour, and `os explain object-reference-unknown` names the one-artifact route

Clause-②: no
Metadata-protocol: none

- The finding on a validation rule that reads through a nullable reference, and the upgrade-guide entry `validation-rule-nullable-reference-hop-refused`, now say how the two repairs differ. For a blocking rule, `required: true` keeps today's refusal of an empty reference, while the `conditional` starts accepting that write with the rule skipped. For an advisory rule (`severity: 'warning'` or `'info'`) the `conditional` keeps today's behaviour, while `required: true` starts refusing that write.
- `os explain object-reference-unknown` now says that a `lookup` or `master_detail` whose target another app package defines resolves on `os validate`, `os build` and `os lint` only when the two packages are built as one artifact with `composeStacks(stacks, { manifest: 'preserve' })`, and that a `dependencies` entry does not resolve it there.

What is refused does not change.
