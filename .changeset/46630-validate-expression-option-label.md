---
'@objectstack/lint': patch
'@objectstack/mcp': patch
---

fix(mcp): `validate_expression` refuses a choice field compared with an option's label, as the save does

Clause-②: no
Metadata-protocol: none

Who sees it: an MCP client or agent that checks a validation rule or a flow condition with `validate_expression` before it saves it.

- **Before:** `record.stage == 'Closed Lost'`, where the option's stored value is `closed_lost`, answered `ok: true`, and the save then refused the rule or the flow (`validation-condition-option-label`, `flow-condition-option-label`).
- **Now:** the tool answers `ok: false` with the save's own refusal: the rule id as `code`, and a message that names the value to write. It does so for a validation rule, whatever its `severity`, and for the start, edge and `decision` conditions of a record-triggered flow, and for a condition of a time-relative flow.

The tool now asks every rule the save runs on an object or a flow and gives what each says because of the expression, so a rule added to the save reaches the tool without a change to it. One more finding arrives with this: the warning `flow-time-relative-antipattern`, on the start condition of a record-triggered flow that tests a date for equality. It leaves `ok` as it was. The two warnings on a stored field's `expression` now carry their rule id as `code`.

Without `startCondition`, a flow condition is judged both as the start condition and as a condition after it, and what either position refuses is refused. For an edge or a `decision` condition, pass the flow's `startCondition`.

In `@objectstack/lint`, `judgeAuthoredSiteExpression` returns these findings with their rule id as `rule`.
