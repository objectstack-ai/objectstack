---
'@objectstack/lint': minor
'@objectstack/spec': minor
---

fix(lint)!: refuse a validation rule that compares or computes with a nullable field of the referenced record without a null test

Clause-②: no (narrowing)
Metadata-protocol: narrowed
Skills-docs: follow-up owed — skills/objectstack-formula/SKILL.md

<!-- adr-0087: registered validation-rule-nullable-related-field-operand-refused -->

**BREAKING.** A validation rule whose `condition` or `when` applies an ordering or arithmetic operator to a field of the referenced record (`record.amount > record.invoice.amount`) is now refused as `expression-invalid` when the referenced object declares that field neither `required` nor with a default and nothing tests it for null. The same comparison on the record's own nullable field was already refused. `os validate`, `os lint` and `os build`, the publish gate on an `object` and on an `object_extension` write, and the MCP `validate_expression` tool at a validation site give the same verdict. Until now all of them accepted the rule, and a save was refused as unevaluable whenever the related field was empty (an advisory rule was skipped).

FROM `record.amount > record.invoice.amount` TO `record.invoice.amount != null && record.amount > record.invoice.amount`.

`has(record.invoice.amount)` is no guard. Where `invoice` itself is optional, the rule still also needs the `conditional` whose `when` is `record.invoice != null`; the finding names both. Equality, a formula, and a reference whose target object the build or the door cannot see are not judged. A read of more than one hop was already refused. Stored metadata is not rewritten or refused at boot; the next publish of an object carrying such a rule is refused with the guard named. No example app or first-party object is affected.
