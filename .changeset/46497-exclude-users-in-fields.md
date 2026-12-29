---
'@objectstack/spec': minor
'@objectstack/plugin-approvals': minor
'@objectstack/lint': minor
'@object-ui/app-shell': patch
'@object-ui/console': patch
---

feat(approvals): an approval step can keep the people its record names from approving (`excludeUsersInFields`)

Clause-②: yes (widening)
Metadata-protocol: added

`excludeSubmitter` keeps the person who submits a record from approving it. Somebody else the record names, such as the engineer who drew up a change order that a colleague submits, could still approve it when they held the position the step asks, or when the request was handed to them. The approval node now takes an optional `excludeUsersInFields`, a list of user fields of the record:

```ts
config: {
  approvers: [{ type: 'position', value: 'engineering_lead' }],
  excludeUsersInFields: ['created_by', 'design_engineer'],
}
```

- The fields are read once, from the record as it stands when the request opens. The people in them are taken off the approvers, the fallback approvers and the administrators. Where nobody is left, `onEmptyApprovers` decides; `'auto_approve'` is refused beside this option.
- While the request waits they cannot approve it, as an administrator or through a link either, and it cannot be reassigned or escalated to them. They can still reject it.
- The number of approvals the step asks stays the same. A `per_group` group, or a place of a `quorum` with `minApprovals`, that they leave open is filled through `onEmptyApprovers`. Where nobody can fill it, the request says so and waits for an administrator to reassign it.
- The request's timeline says that people were removed and who decides instead. It names neither the people nor the field.
- A step that cannot find out who they are does not open: the object has no such field, or the record or the accounts cannot be read.

`os lint` and the save doors refuse a field the object does not have (`approval-exclude-field-unknown`) and warn about one that holds no users (`approval-exclude-field-not-a-user`). Studio's approval step shows the setting, in English and Chinese.

Also fixed: when an exclusion takes somebody's out-of-office substitute off a step, the timeline and the notices no longer say that the substitute has the slot. This applies to `excludeSubmitter` too.

A flow that does not set the option behaves as before.
