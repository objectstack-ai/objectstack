---
'@objectstack/lint': patch
'@objectstack/mcp': patch
'@object-ui/console': patch
---

fix(mcp): `validate_expression` refuses a choice field compared with an option's label, as the save does

Clause-②: no
Metadata-protocol: none

Who sees it: an MCP client or agent that checks a validation rule or a flow condition with `validate_expression` before it saves it.

- **Before:** `record.stage == 'Closed Lost'`, where the option's stored value is `closed_lost`, answered `ok: true`, and the save then refused the rule or the flow (`validation-condition-option-label`, `flow-condition-option-label`).
- **Now:** the tool answers `ok: false` with the save's own refusal: the rule id as `code`, and a message that names the value to write. It does so for a validation rule, whatever its `severity`, for the start, edge and `decision` conditions of a record-triggered flow, and for the conditions of a time-relative flow, its start condition included, which the save leaves alone.

The tool now asks every rule the save runs on an object or a flow and gives what each says because of the expression, so a rule added to the save reaches the tool without a change to it. (One limit, which no rule meets today: a rule about a constant condition is not heard when the expression is `true` itself.) One more finding arrives with this: the warning `flow-time-relative-antipattern`, on the start condition of a record-triggered flow that tests a date for equality. It leaves `ok` as it was. The two warnings on a stored field's `expression` now carry their rule id as `code`.

Without `startCondition`, a flow condition is judged both as the start condition and as a condition after it, and gets the findings of either position, warnings as well as refusals. So `record.due == today()` on an edge or a `decision` of a record-triggered flow gets `flow-time-relative-antipattern` there, which the save gives only at the start condition. For an edge or a `decision` condition, pass the flow's `startCondition`, or `'true'` where the flow has none: the answer is then the save's. The input's description, the served skill text and the Console's copy of that text say so.

In `@objectstack/lint`, `judgeAuthoredSiteExpression` returns these findings with their rule id as `rule`.
