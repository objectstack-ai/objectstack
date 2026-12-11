---
'@objectstack/lint': patch
---

feat(lint): warn when an action writes as the caller on an object no permission set its invokers hold lets them write

Clause-②: yes
Metadata-protocol: none

`os validate` now warns `action-caller-write-ungranted` when an action performs a record write under the invoking user's own identity and no permission set that can invoke the action grants that write. Two action shapes are judged: the declarative `operation: 'update'` action, which updates the current record as the caller, and a `type: 'flow'` action whose target flow runs `runAs: 'user'` (the default), through its `create_record`, `update_record` and `delete_record` nodes. Before, the pair passed every check and every invocation by those users was refused permission-denied at run time.

The invoking sets are the ones whose `systemPermissions` cover the action's `requiredPermissions` (a flow action adds its flow's own list), or, when the action declares none, the sets that read the action's object. A script action and a flow declared `runAs: 'system'` run elevated and are not judged. It is a warning, never a refusal, because a grant can come from another installed package. `os explain action-caller-write-ungranted` gives the full reasoning.

The package exports `validateCallerWriteUngranted`, `ACTION_CALLER_WRITE_UNGRANTED` and the finding types.
