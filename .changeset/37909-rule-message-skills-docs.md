---
'@objectstack/skills': patch
'@objectstack/spec': patch
---

docs(skills): the objectstack-data validation rules teach a rule message's `{{ }}` holes

Clause-②: no
Metadata-protocol: none

`skills/objectstack-data/rules/validation.md` gains § Messages — Record Values in `{{ }}` Holes, teaching what the refusal sentence does since validation rule messages were rendered at run time: a hole names one of the object's own fields under `record` (the judged record) or `previous` (the stored row before an update, empty on insert), with at most one whitelisted formatter; a bare `| currency` formats in the organization's default currency, and with none set that hole renders empty while the server log names the setting (Setup → Localization); a field holding its own currency names the code (`| currency:EUR`) or uses `| number:2`; a field the person whose write was refused cannot read, or sees masked, renders empty, `default:` included; a translation at `objects.<object>._validations.<rule>.message` takes the same holes and is filled first; the sentence is plain text.

§ Incorrect vs Correct is gone: its one example (a rule with no `events` runs on insert and update; scope it with `events: ['update']`) restated § Events.

The upgrade entry `validation-rule-message-template-holes` (`@objectstack/spec`) names the same field before and after in its example: `Total {total_price} is below {received_amount}` becomes `Total {{ record.total_price | currency }} is below {{ record.received_amount | currency }}`.
