---
'@objectstack/spec': minor
'@objectstack/service-automation': minor
'@objectstack/objectql': minor
'@objectstack/metadata-protocol': minor
'@objectstack/lint': minor
'@object-ui/app-shell': minor
'@object-ui/i18n': minor
---

feat(automation): a `create_record` step creates one record per item of a list

Clause-②: yes (widening)
Metadata-protocol: added
Skills-docs: follow-up — the automation skill's `create_record` row gets the list form in a PR of its own; `content/docs/automation/flows.mdx` and `hooks.mdx` carry it here

A `create_record` node takes an optional `collection`, a CEL value envelope or an inline array, and creates one record per item in one step. `fields` is computed once per item, with the item bound to `iteratorVariable` (`item` when absent) and its position to an optional `indexVariable`. A list holds at most 10,000 items. A node without `collection` is unchanged.

- **Every record passes what a record created alone passes**: permissions, field security, hooks, validation, reference checks and audit. The records reach the database in groups, which took about a third of the time of a `loop` around a `create_record` when measured with 1,000 records.
- **`outputVariable` holds the result**: `{ total, created, refused, ids, refusals }`. `refusals` lists the first 200 refused records as `{ index, message, code? }`, with `refusalsTruncated: true` when there were more. The node id carries the three counts.
- **A refused record does not fail the step**, also when all are refused; the run's log then carries a warning. A run that may not create the object at all, a value that cannot be computed, and a fault do fail it. The records created before a fault stay, and a `fault` path can read `outputVariable`.
- **A group that is refused is undone and written one by one**, so both kinds of hook can run twice for a record of that group.
- A dry run reports one write with the first 200 rows and makes none.
- **`@objectstack/spec`**: `CreateRecordConfigSchema` declares `collection`, `iteratorVariable` and `indexVariable`, and refuses either name without a list (published as `dependentRequired`). `IDataEngine` declares the optional `insertMany`, with its outcome type `InsertManyOutcome`. `FlowDryRunWriteStep` gains `rows` and `rowsTruncated`.
- **`@objectstack/objectql`** exports `canRunInSavepoint(engine)`: would `runInSavepoint` run a write in a savepoint now.
- **`@objectstack/metadata-protocol`** exports `StoredRows`.
- **`@objectstack/lint`**: the item and index names are known inside that node's `fields` and refused elsewhere. The new rule `flow-template-list-create-record` (error) refuses a `{{ node.id }}` or `{{ node.record.x }}` hole that reads the single record of a node that creates a list; it is exported as `FLOW_TEMPLATE_LIST_CREATE_RECORD`.
- **Studio**: the node's form has the three keys, the variable picker offers the item names in that node and the parts of the result after it, and the Debug run answers a list result.
