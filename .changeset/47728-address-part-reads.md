---
'@objectstack/lint': minor
'@objectstack/spec': minor
---

feat(lint)!: an expression that misreads a part of an address is refused when it is saved

Clause-②: yes (narrowing)
Metadata-protocol: narrowed
Skills-docs: follow-up #48024

<!-- adr-0087: registered address-part-read-refused -->

**BREAKING** `os validate`, `os build`, `os lint` and the save or publish of the item refuse two reads of an `address` field (`expression-invalid`).

- **A part an address does not have.** FROM `record.billing_address.zip` TO `record.billing_address.postalCode`; FROM `country_code` TO `countryCode`. The parts are `street`, `city`, `state`, `postalCode`, `country`, `countryCode` and `formatted`. Judged in:
  - a field's `expression`, `visibleWhen`, `readonlyWhen`, `requiredWhen`, `settledWhen`, `uiReadonlyWhen` and `conditionalFormatting` conditions, and a select option's `visibleWhen`;
  - an object's `uiReadonlyWhen`, a field group's `visibleWhen` and a validation rule;
  - an action, a sharing rule, a hook condition and a flow condition.

  On a record without that part, a computed field was empty and a rule that reads it directly refused the save.
- **A field whose value is an optional read nothing closes.** FROM `expression: "record.billing_address.?city"` TO `expression: "record.billing_address.?city.orValue(null)"`. A stored field refused every save in which that read was the value, also with the city filled in; a `formula` field read `{}`.

**A stored address can hold another part, and then such an expression did answer.** A record write that carries an undeclared part is refused only on a deployment that has attested `os migrate value-shapes`, or set `OS_DATA_VALUE_SHAPE_STRICT_ENABLED=1`. Everywhere else it is saved with a warning in the log, also today. The expression is refused on both. `os migrate value-shapes` counts the records that hold such a part, field by field, with sample ids. Move the value before you change the expression: `zip` or `zipCode` to `postalCode`; a part with no declared counterpart (`district`) to a declared part or to a field of its own, and read that field.

The MCP tool `validate_expression` reports both for a formula field, a validation rule and a flow condition, as the save does.

Stored metadata keeps loading; its next save is judged. Not judged: an address on a linked record (`record.account.billing_address.zip`), a `defaultValue`, and a page's own conditions.
