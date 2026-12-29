---
'@objectstack/service-automation': patch
'@objectstack/plugin-approvals': patch
'@objectstack/runtime': patch
'@objectstack/trigger-api': patch
'@objectstack/trigger-record-change': patch
'@objectstack/core': patch
---

fix(service-automation)!: a flow works on a row a person sent only if that person may read it

Clause-②: yes (narrowing)
Metadata-protocol: none

<!-- adr-0087: not-required (no-migration-prescription) no authorable key or accepted value changes and no stored row is rewritten; what narrows is which rows a `map` step starts its flow on, and the ways out are choices of the flow's author -->

**BREAKING** for flows with a `map` step whose items are records. An item with an `id` names a row; the step now loads that row and gives it to the item's flow. Everybody who supplied values to the run must be able to read it, by the access they have at that moment: the person who started the run or whose write started it, and whoever sent a decision's outputs, a screen's answers or a resume's values. Approving alone supplies nothing. The rule holds under `runAs: 'system'` too. One row that is not delivered fails the step before any item starts, and the error names no row.

What stops, and what to do instead:

- **A button that starts reviews of rows its user cannot read stops working.** Start that flow on a schedule: nobody supplies values to a scheduled run, and it maps its rows as before.
- **An item's own values are no longer its record.** The record is the stored row, so a condition, a request's snapshot and an approver taken from the record use what is stored. A key of the item that is no field of the row reaches the item's flow through the step's `input`, and is read there as `vars.<name>` (before: `record.<name>` or `trigger.<name>`).
- **The object of the items is the step's `itemObject`, else the object of the action or trigger that started the run.** A name in the start request or in the item does not count. Without one, an item is data: its flow has no record, and an approval step in it answers `no target object`. Declare `itemObject` on the step.
- **An approval step opens on the object of its run only**, no longer on one named by an `object_name` key of the record. Start the flow from an action or a trigger of the object, or declare `itemObject`.
- **An account that is closed reads nothing**, so a run it supplied values to starts no further items. Start the flow again as somebody else.
- **Server code that starts or resumes a run with values and names no user** starts no items that are records. Pass the user's `userId`, or `startedBySystem: true` for a run no person asked for.

At the upgrade:

- A run that was paused before it does not record who supplied its values. It is judged by its starter where its record shows that nobody else answered it, and starts no further items otherwise. Such a run fails at its `map` step with `this run does not say who supplied its values`: start the flow again for the items that are left.
- Approval requests that are open keep the snapshot and the approvers they were opened with. An administrator should look at the open requests of flows that review a list of records, and have doubtful ones recalled and opened again.

`@objectstack/core` exports `suppliedBy`, `valueSupplierOf` and `STARTED_BY_KEY`, with which a door or a trigger of a plugin says who supplied the values it hands a run.
