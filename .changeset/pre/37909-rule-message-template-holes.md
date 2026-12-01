---
'@objectstack/lint': minor
'@objectstack/spec': minor
---

feat(lint)!: a validation rule's message is a `{{ }}` template over the judged record, and a single brace there is refused

Clause-②: no (narrowing)
Metadata-protocol: narrowed

<!-- adr-0087: registered validation-rule-message-template-holes -->

**BREAKING** accept-set narrowing, shipped as `minor`: a validation rule's `message`, and each `objects.OBJECT._validations.RULE.message` translation, that carries a single-brace `{…}` or `${…}` token was accepted before and is refused now by `objectstack validate`, `objectstack compile` and the runtime publish gate (rule `expression-invalid`, an error; `422` on an `object`, `object_extension` or `translation` write). The schema is unchanged: `message` stays a string and the parse does not judge it, so a stored rule or bundle keeps loading and is judged at its next save.

The message is now a `{{ }}` template (ADR-0032 §3) over the record the rule judged. A hole names one of the object's own fields, one segment deep, under `record` (the merged record the rule judged) or `previous` (the stored row before an update), with an optional whitelisted formatter: `{{ record.total_price | currency }}`. The doors judge every rule message (a nested `conditional` branch's and an `objectExtensions[]` entry's included) and every translation of one with `closedScopeTemplateRefusal`, then compile it as a `template`, and refuse:

- a single-brace `{…}` or `${…}` token, with its `{{ }}` spelling where the token names a field under `record` or `previous`;
- a hole over any other root (`{{ amount }}`, `{{ current_user.name }}`);
- a hole naming the whole root (`{{ record }}`), reading through a field (`{{ record.account.name }}`), or naming a field the object does not declare (`{{ record.totl }}`, with the nearest field named);
- a hole holding logic or an unknown formatter.

Filling the holes at run time is the next change on this card; until it lands, a hole that passes the doors is returned as written.

- **Exports.** `@objectstack/spec/data` gains `VALIDATION_RULE_MESSAGE_TEMPLATE_ROOTS` (`['record', 'previous']`). The `message` describe of the six validation-rule variants and of the `_validations` translation entry now state the template.
- **The ADR-0087 ledger** gains the semantic entry `validation-rule-message-template-holes` under step 19.

FROM → TO:

- `message: 'Support Config must be { tier: standard|premium|enterprise, seats?: >=1 }.'` → `message: 'Support Config must name a tier (standard, premium or enterprise) and, if it sets seats, at least 1 seat.'`
- `message: 'Total {total_price} is below {received_amount}'` → `message: 'Total {{ record.total_price | currency }} is below {{ record.received_amount | currency }}'`

One-line fix: run `objectstack validate`, then reword each refused message without braces or write each token as the `{{ record.FIELD }}` hole the finding names, in the authored message and in every translation of it.
