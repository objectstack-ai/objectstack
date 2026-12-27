---
'@objectstack/lint': minor
'@objectstack/spec': minor
---

fix(lint)!: a null test spelled on the optional read `record.?field` no longer counts as a guard

Clause-②: yes (narrowing)
Metadata-protocol: narrowed
Skills-docs: none — the skills and docs teach the plain spelling, `!isBlank(record.x)` or `record.x != null`

<!-- adr-0087: registered null-test-on-an-optional-read-no-guard-refused -->

**BREAKING.** `os validate`, `os lint`, `os build`, the publish gate and the MCP `validate_expression` tool now refuse, as `expression-invalid`, a condition whose only null test is spelled on the optional read:

- `!isBlank(record.?amount) && record.amount > 1`
- a `conditional` rule with `when: !isBlank(record.?invoice)` and `then: record.invoice.number == 'x'`

For an empty field the optional read is a value that is not blank, so the test is true and the comparison is reached with nothing to compare. All of these doors accepted the rule, and a save that left the field empty was then refused. `record.?amount != null` cannot be evaluated on any record, so it guards nothing either.

This applies wherever the null check runs: validation rules (blocking and advisory, nested branches included), a field's `requiredWhen`, a hook's `condition`, and the start, edge and decision conditions of a record-triggered flow.

FROM `!isBlank(record.?amount) && record.amount > 1` TO `!isBlank(record.amount) && record.amount > 1`. The finding names the plain spelling. No switch restores the old behaviour.

`record.?amount.orValue(0) > 1` is not affected. Stored metadata is not rewritten or refused at boot; the next publish of an item carrying such a test is refused. No example app or first-party object uses the spelling.
