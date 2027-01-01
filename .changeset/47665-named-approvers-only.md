---
'@objectstack/spec': minor
'@objectstack/plugin-approvals': minor
'@objectstack/lint': patch
'@objectstack/plugin-security': patch
'@object-ui/app-shell': minor
'@object-ui/i18n': minor
'@object-ui/console': patch
---

Clause-②: yes (widening)
Metadata-protocol: added

An approval step can be left to the people it names, and can name people who may step in for them. Both settings are new, optional, and off when they are not written; a step that sets neither behaves as before.

- **`namedApproversOnly`** on an approval step: while its request waits, nobody but the step's approvers can decide, move or end it. An administrator cannot approve, reject or recall it; an approver cannot hand it on; an out-of-office substitute is not put in; the submitter cannot recall it. Only when nobody on the step can decide it any more may an administrator reassign it, to another person and never to themselves. Where the step finds nobody as it starts, the administrators the default `onEmptyApprovers: 'admin_rescue'` asks may likewise only reassign the request. Settings of the same step that would open another way (`escalation.action` other than `notify`, `onEmptyApprovers: 'auto_approve'`, `recallBy: 'record_editors'`) are refused beside it, with the key to change.
- **`standbyApprovers`** on an approval step: people who are not asked, and may open the request and approve or reject it. One decision of theirs ends the step, and its history says that a stand-by approver decided (`sys_approval_action.via_standby`).
- A request's `viewer` block carries `named_approvers_only`, `can_override_reassign` and `can_decide_as_standby`, and the inbox and the record page offer only what the server accepts.
- Saving a flow in a deployment refuses a `platform_admin` entry among `standbyApprovers`, as it does among the approvers and the fallback approvers.
- When a renamed position's old name is still held by a stand-by approver's place, the rename report lists it with the other references left behind.
