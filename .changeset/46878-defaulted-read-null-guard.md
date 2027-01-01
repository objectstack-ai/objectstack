---
'@objectstack/lint': minor
'@objectstack/spec': patch
---

fix(lint)!: a condition that gives an empty field a default with `.orValue()` and then compares or calculates with it is refused (`expression-invalid`)

Clause-②: no (narrowing)
Metadata-protocol: narrowed
Skills-docs: follow-up owed (`skills/objectstack-data/references/data-hooks.md` calls `previous.?done.orValue(false)` safe in its sentence on operands of `<`, `>` and `+`)

<!-- adr-0087: registered defaulted-read-of-a-nullable-field-operand-refused -->

**BREAKING** accept-set narrowing in `os validate` / `os build` / `os lint`, at the publish of an object, a hook or a flow, and in the MCP `validate_expression` tool.

- **Before.** `record.?amount.orValue(0) > 1` passed every check. The default of `orValue` stands in only where the key is missing, and a record carries every field its object declares. So a record with `amount` empty still gave the operator a null, and the save was refused as one the rule could not judge (an advisory rule was skipped, a flow run failed).
- **Refused now**, where a plain `record.amount` already was: `<`, `<=`, `>`, `>=`, `+`, `-`, `*`, `/`, `%` and a unary minus on such a read of a field with no `required: true` and no default, with no null test of it before. The sites are a validation rule's `condition` and `when`, a field's `requiredWhen`, a hook's `condition`, and the start, edge and decision conditions of a record-triggered flow. In a validation rule it also covers a field of a related record, `record.account.?credit.orValue(0) > 1`.
- **Not refused.** `==`, `!=` and `in` on such a read, a field that can never be empty, a read that a null test guards, and formula fields.
- **The message for `record.?amount > 1`** no longer offers `.orValue(<default>)` as a way out. It names the two repairs below.
- **Not changed.** Stored metadata keeps loading; only its next save or publish is judged.

**What an author does.** FROM `record.?amount.orValue(0) > 1` TO `coalesce(record.amount, 0) > 1`, which judges an empty field as 0. Or TO `has(record.amount) && record.amount != null && record.amount > 1`, which is false while the field is empty. On `previous`, which is null on an insert, FROM `previous.?amount.orValue(0) > 1` TO `(has(previous.amount) ? coalesce(previous.amount, 0) : 0) > 1`.
