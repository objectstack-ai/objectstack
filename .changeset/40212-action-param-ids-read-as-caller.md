---
'@objectstack/spec': minor
'@objectstack/runtime': minor
---

feat(actions)!: a record id in an action's reference params is read as the caller before the action runs; `checkAsCaller: false` exempts a param

Clause-②: yes (narrowing)
Metadata-protocol: semantic
<!-- adr-0087: not-required (no-migration-prescription) no authorable key is removed, renamed or retyped and no stored row is rewritten; what narrows is which calls a door admits, and whether an action's param legitimately names a record its caller cannot read is the author's judgement, which no conversion can make -->

An action body runs elevated, and until now the door read only `recordId` and `params._selectedIds` in the caller's own scope. A record id that arrived in the action's own params (a `lookup`, `master_detail`, `user` or `tree` param) reached the body unjudged. So a REST or MCP caller, who draws no picker, could hand a body a record they cannot read, and the body acted on it as the system.

Now every action checks such ids by default. Before anything runs, the door reads each id a reference param carries (each element of a `multiple` param) with the same caller-scope read it uses for `_selectedIds`. An id the caller cannot read refuses the call with `404 RECORD_NOT_FOUND`, and an id that names nothing gets the same answer. This holds on every door that starts an action (REST `/actions`, MCP `run_action`, the host's `dispatchAction` and the tool-record door), for a script body, a handler, a flow, a declarative update and an api forward alike. A field-backed param is read on the object its field references (through `objectOverride` when one is named), and a `user` param is read on `sys_user`. A value that is not an id (an object, a boolean, a nested list) is refused `400 VALIDATION_FAILED`, and a param whose field or target object the door cannot resolve declines `503`, so no id reaches the body unread. An empty value is not read, and nor is a call made as the system.

The screen-resume door (`resumeActionRun`) re-reads the run's subject record here, and not the record ids a screen submits, because a run does not record the action that started it. Those ids are read against the screen's own fields: see the entry for a record picked on a flow screen, in this same release.

**BREAKING.** At every door that starts an action, a call whose reference param names a record the caller cannot read now answers `404 RECORD_NOT_FOUND` where it used to run, on every action whose param does not declare `checkAsCaller: false`. Two more refusals are new: a reference param's value that is not an id answers `400 VALIDATION_FAILED`, and a field-backed param whose field or object the door cannot resolve (a field the object does not declare, an `objectOverride` object that does not resolve) declines `503`. No deployment switch restores the old behaviour: the fix is `checkAsCaller: false` on that param, written by the action's author.

**What may change for an existing app.** An action that legitimately takes an id its caller cannot read, typically an administrator's action that names a user or an organization outside the caller's own, now answers 404. Declare `checkAsCaller: false` on that param, and the body owns the check:

```ts
params: [{ name: 'organizationId', type: 'lookup', reference: 'sys_organization', checkAsCaller: false }]
```

A param whose target object the API does not serve for `get` also answers 404, for any caller but the system. A param bound to a field its object does not declare now declines 503 when it carries a value: fix its `field` or `objectOverride`.

`checkAsCaller` is accepted only on a reference param of a registered action (a field-backed one, or one whose `type` is `lookup`, `master_detail`, `user` or `tree`), and it is refused on any other, and on an inline action's param, whose list never reaches the door.

The action editor does not offer the key: its two-state checkbox would draw the default (on) as off. Write `checkAsCaller: false` in the action's source.
