---
'@objectstack/objectql': minor
'@objectstack/metadata-protocol': minor
'@objectstack/spec': minor
---

fix(objectql,metadata-protocol)!: a roll-up names no column the platform never returns

Clause-②: yes (narrowing)
Metadata-protocol: narrowed

<!-- adr-0087: registered roll-up-over-unreturned-column-refused -->

The `summaryOperations` of a `summary` field name no column the platform never returns: a field declared `internal: true`, or a `secret` or `password` field. It names declared columns only: a field its object declares, or a column the platform provisions.

**BREAKING** for a `summary` field whose `relationshipField`, `field` or `filter` names a column the platform never returns or no field declares, on the child object or on one its `filter` reaches:

- Saving the object or object extension (live or as a draft), publishing it and restoring it are refused `422 INVALID_METADATA` at `fields.FIELD.summaryOperations.KEY`, naming the column, and nothing is written. A draft save leaves a name no field declares yet to the publish. A package publish and a commit revert list it in their result's `failed`.
- One that is stored already, or that a package ships in code, is not computed. The server logs one error that names the field, the column and the fix. Writes of the child object succeed, a parent record keeps the value it holds, and a new one gets none.

**BREAKING** for a query, or a write by condition, that filters on a `secret` or `password` field:

- A condition on such a field is judged wherever it stands in a filter, at any depth of `$and`, `$or` and `$not`, as is a `{ $field }` comparand that names one: `400 INVALID_FIELD`, except where it asks only whether the field holds a value. A query that reaches through more than 8 related objects is refused `400 INVALID_QUERY`. Fix: filter on another field.

Migration — FROM: `summaryOperations: { object: 'device', function: 'count', filter: { internal_note: 'x' } }`, where `internal_note` is `internal: true`. TO: `summaryOperations: { object: 'device', function: 'count', filter: { status: 'active' } }`. Fix: name a column that reads return, then publish the object; the next write of a child record that can move the roll-up computes its value. To drop a value a parent keeps, remove the field.

The save of an organization customization takes a roll-up that names no `relationshipField` when the child holds a single reference to the parent beside a list of references: it finds the one the engine reads through.

Unchanged: every roll-up over ordinary columns, and a `filter` that asks only whether a `secret` or `password` field holds a value (`{ api_token: { $null: false } }`).

New on the engine: `ObjectQL#summaryReadRefusal(parent, field, operations, declared?)` answers why a roll-up is not computed, and whether the column is withheld (`withheld`) or declared by no field, or `undefined`.
