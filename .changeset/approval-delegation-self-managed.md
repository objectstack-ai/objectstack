---
'@objectstack/lint': patch
'@objectstack/plugin-approvals': patch
'@objectstack/spec': patch
---

fix(approvals)!: an out-of-office delegation is managed by its delegator; anyone else may only end it early or delete it

Clause-②: yes (narrowing)
Metadata-protocol: none
Skills-docs: none — no published skill states who may change a delegation; `content/docs/automation/approvals.mdx` carries the rule and is updated here

<!-- adr-0087: not-required (no-migration-prescription) no authorable key, accepted metadata value or stored row changes; what narrows is which data update of `sys_approval_delegation` is accepted from a caller who is not its delegator -->

**BREAKING** accept-set narrowing of an update to `sys_approval_delegation`, through every data door. On a delegation whose stored `delegator_id` is not the caller, an update may only move `valid_until` to an earlier moment. An update that changes any other column, moves the end later, clears it or gives one that cannot be read is refused whole with `403 FORBIDDEN`, and nothing is written. An update by a predicate that reaches several delegations is judged for each of them, and one refused row refuses it whole. A data import a user runs is judged row by row the same way.

Unchanged: a delegator's own delegations, creating one, deleting one, and writes the platform makes in a system context.

What to do: the delegator changes their own delegation. Someone else who has to stop it sets an earlier end, or deletes it. To hand over approvals that are already waiting, use `reassign` on the request.

The refusal carries a `userMessage` in the caller's language, `approval_delegation_not_delegator` in `BUILTIN_OPERATION_MESSAGES`. In the console, Edit is offered on the caller's own delegation, and a new action, End Delegation, on anyone else's that has not ended (`@objectstack/lint` knows it by name: a row table that names it is not warned about).
