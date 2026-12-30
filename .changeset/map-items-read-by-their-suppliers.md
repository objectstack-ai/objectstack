---
'@objectstack/service-automation': minor
'@objectstack/spec': minor
'@objectstack/lint': minor
'@objectstack/plugin-approvals': patch
'@objectstack/runtime': patch
'@objectstack/trigger-api': patch
'@objectstack/trigger-record-change': patch
'@objectstack/core': patch
'@objectstack/metadata-core': patch
'@object-ui/app-shell': patch
---

fix(service-automation)!: a flow works on a row a person sent only if that person may read it

Clause-②: yes (narrowing)
Metadata-protocol: semantic — a `map` step that is already written gives its item flow another record, or none: `map-item-is-a-stored-row-of-item-object`

<!-- adr-0087: registered map-item-is-a-stored-row-of-item-object -->

**BREAKING** for flows with a `map` step.

- **With `itemObject`, an item with an `id` is a record.** The step loads that row of the object, and the stored row is the record of the item's flow, in every run, a scheduled one included. Everybody who supplied values to the run must be able to read it, by the access they have at that moment: the person who started the run or whose write started it, and whoever sent a decision's outputs, a screen's answers or a resume's values. Approving alone supplies nothing. The rule holds under `runAs: 'system'` too. One row that is not delivered fails the step, and the error names the object and no row. An `id` that is a whole number is read as its text, and its flow gets it as text (before: such an item was data); any other value that is no text, or an empty text, fails the step.
- **Without `itemObject`, an item is data.** Its flow starts with no record and no object, neither the item nor the record of the run that maps it.

What stops, and what to do instead:

- **A step without `itemObject` whose item flow works on a record.** An expression on `record` fails, and an approval step answers `no target object`. Declare `itemObject` with the object of the rows. This holds for a list of the object of the action or trigger that started the run too. `objectstack validate` now reports such an item flow where an expression of it reads `record`; it does not report one that only holds an approval step.
- **A step without `itemObject` over a list that is no list of records, whose item flow works on the record of the run that maps it**, such as one approval for each name in a list, all on one document. It answers `no target object` too. Declare `itemObject` with the object of that record, give each item its id (`names.map(n, {'id': record.id, 'name': n})`), and hand the name on through `input`.
- **A button that starts reviews of rows its user cannot read.** Start that flow on a schedule: nobody supplies values to a scheduled run, so it maps every stored row its own steps choose.
- **An item flow that reads a key of the item that is no field of the row**, or the record of the run that maps it. Hand the value to the item's flow through the step's `input`, and read it there as `vars.<name>` (before: `record.<name>` or `trigger.<name>`). `previous` is not handed on either.
- **A step without `itemObject` whose items carry an `id`, whose item flow, or a flow it calls, runs as the system, in a run a person, an agent or a guest supplied values to.** The step fails. Declare `itemObject`. An item that names no stored row carries no `id`.
- **A step that declares `itemObject` for a list whose `id`s are not rows of that object.** Declare the right object, or leave `itemObject` out where the items are data.
- **An approval step on an object named by an `object_name` key of the record.** It opens on the object of its run only. Start the flow from an action or a trigger of the object, or declare `itemObject`.
- **A run that an account supplied values to which is closed since.** It starts no further items that are records. Start the flow again as somebody else.
- **An agent's flow that runs as the system and whose write starts a second flow.** The second flow starts no items that are records. Start it from a person's action or on a schedule.
- **Server code that starts or resumes a run with values and names no user.** It starts no items that are records. Pass the user's `userId`, or `startedBySystem: true` for a run no person asked for.

At the upgrade:

- A run that was paused before it does not record who supplied its values. It is judged by its starter where its record shows that nobody else answered it, and starts no further items that are records otherwise. Such a run fails at its `map` step with `this run does not say who supplied its values`: start the flow again for the items that are left.
- Approval requests that are open stay as they were opened.

`@objectstack/core` exports `suppliedBy`, `valueSupplierOf` and `STARTED_BY_KEY`, with which a door or a trigger of a plugin says who supplied the values it hands a run.
