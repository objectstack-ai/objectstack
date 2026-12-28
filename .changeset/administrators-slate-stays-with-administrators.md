---
'@objectstack/plugin-approvals': patch
---

fix(plugin-approvals)!: an approval that falls to the organization's administrators stays with the administrators

Clause-②: no (narrowing)
Metadata-protocol: none

<!-- adr-0087: not-required (no-migration-prescription) no authorable key, accepted value or public export changes, and no stored row is rewritten; what narrows is who holds a slot on the administrators' slate of a request opened from now on -->

**BREAKING** narrowing of who an approval request opens on, for the default `onEmptyApprovers: 'admin_rescue'` only. No switch restores the old behaviour.

When a slate names no one, the request opens on the organization's administrators. That slate is addressed to a role, so it keeps every administrator, whether or not one of them has declared an out-of-office delegation, as a group-routed approver already does. Each of them is told once, by `approval.requested`.

A request addressed to a named person still follows that person's out-of-office delegation, and so does a person named in `fallbackApprovers`. Requests already open keep the approvers they have.

To have someone who is not an administrator decide such a request, staff the approver the step names, name a person in `fallbackApprovers`, or hand the one request on with `reassign`.
