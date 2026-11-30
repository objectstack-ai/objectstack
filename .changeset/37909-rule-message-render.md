---
'@objectstack/objectql': minor
'@objectstack/spec': minor
'@objectstack/lint': minor
---

feat(objectql): a validation rule's refusal fills its message's `{{ }}` holes with the judged record's values

Clause-②: yes (widening)
Metadata-protocol: semantic

A validation rule's `message`, and the translation of it a refusal shows, is now filled when a write is refused: `{{ record.FIELD }}` shows the merged record the rule judged and `{{ previous.FIELD }}` the stored row before an update, through the template formatters (`currency`, `number`, `percent`, `date`, `datetime`, `upper`, `lower`, `trim`, `truncate`, `default`, `json`). `Total {{ record.total_price | currency }} is below what was received ({{ record.received_amount | currency }})` now reads `Total $1,200.00 is below what was received ($1,500.00)`. Before, the sentence was returned as written, holes and all. A message with no `{{` is returned exactly as before.

- **What a hole may show.** A hole shows a field only when the person whose write was refused may read it unmasked, as the security service answers for that write. A field they cannot read, a field masked for them, a `secret` / `password` or `internal` field, a field the object does not declare, a read through a field (`{{ record.account.name }}`) and a hole over any other root render empty. If the security service is registered but cannot answer, answers nothing or fails, every hole renders empty. The rule's verdict never depends on the sentence, and no value is added to the error's other fields.
- **Formatting.** The formatters render in the refusal's language. `| currency` with no argument formats in the organization's default currency (Setup → Localization, `localization.currency`); `| currency:EUR` names one. If the organization has no default currency, a `| currency` hole with no argument renders empty, the rest of the sentence renders, and a warning in the server log names the setting to fill; the amount is never formatted in a currency nobody chose. `{{ previous.FIELD }}` renders empty on an insert.
- **Translations first.** The translation for the refusal's language is filled first. A translation that does not render (one stored before `objectstack validate` judged it) is replaced by the authored message, filled, and a warning in the server log names the translation. An authored message that does not render is shown as written, as before, and the log names the rule.
- **Exports.** The roots export added by the previous change on this card is renamed before its first release: `VALIDATION_MESSAGE_TEMPLATE_ROOTS` → `VALIDATION_RULE_MESSAGE_TEMPLATE_ROOTS` (`@objectstack/spec/data`), so it does not read as part of `@objectstack/spec/system`'s `VALIDATION_MESSAGE_*` field-constraint catalog.

What changes for a deployed app: a rule message that already carries a `{{ record.FIELD }}` hole shows the value from this release. Nothing to rewrite.
