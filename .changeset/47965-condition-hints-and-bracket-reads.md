---
'@objectstack/lint': minor
'@objectstack/spec': patch
'@objectstack/formula': patch
'@object-ui/i18n': patch
---

fix(lint)!: a condition that compares or calculates with a field read in brackets, `record['amount'] > 1`, is refused where the field can be empty, and the advice for an optional read names a default that also covers null

Clause-②: no (narrowing)
Metadata-protocol: narrowed
Skills-docs: none

<!-- adr-0087: registered bracket-read-of-a-nullable-field-operand-refused -->

**BREAKING** accept-set narrowing in `os validate` / `os build` / `os lint`, at the publish of an object, a hook or a flow, and in the MCP `validate_expression` tool.

- **Before.** `record.amount > 1` was refused where `amount` can be empty and nothing tests it. `record['amount'] > 1` is the same read and passed. Then a save of a record with `amount` empty was refused as one the rule could not judge (an advisory rule was skipped, a flow run failed).
- **Refused now**, as the dot spelling is: `<`, `<=`, `>`, `>=`, `+`, `-`, `*`, `/`, `%` and a unary minus on `record['amount']`, `previous['amount']` and `record[?'amount'].orValue(0)`. The sites are a validation rule's `condition` and `when`, a field's `requiredWhen`, a hook's `condition`, and the start, edge and decision conditions of a record-triggered flow.
- **Accepted now.** A null test in brackets counts for the dot read: `record['amount'] != null && record.amount > 1` was refused by mistake.
- **Not judged.** A computed name (`record[vars.field]`), `==`, `!=` and `in`, a field that can never be empty, and formula fields.
- **Not changed.** Stored metadata keeps loading; only its next save or publish is judged.

**What an author does.** FROM `record['amount'] > 1` TO `has(record.amount) && record.amount != null && record.amount > 1`, which is false while the field is empty. Or TO `coalesce(record.amount, 0) > 1`, which judges an empty field as 0.

**The advice.** For `record.?amount > 1`, and for a read of `previous` on an insert, the message offered `record.?amount.orValue(<default>)`. That default does not cover a stored null, so the next check refused it. The message now offers `coalesce(record.?amount.orValue(null), <default>)`, which covers a missing value and a null. The advice in Studio (English and Chinese) and in the assignment-rule form of Setup (eleven languages) says the same. In the params of the `cel-optional-read` refusal, `defaulted` carries the new spelling.
