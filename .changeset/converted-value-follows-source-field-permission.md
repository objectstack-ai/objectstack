---
'@objectstack/plugin-security': minor
'@objectstack/lint': minor
'@objectstack/types': minor
'@objectstack/spec': patch
---

feat(plugin-security)!: a home amount and a base quantity follow the field permission of their source

Clause-②: no (narrowing)
Metadata-protocol: semantic — no key and no accepted value changes, but an unchanged `currencyConfig.homeAmount` or `unitConfig.baseQuantity` now has its stored result served by the field permissions of the amount or quantity that declares it.

**BREAKING: a behaviour change for every app that declares `homeAmount` or `baseQuantity` and restricts who reads the declaring field.** The stored home amount (`currencyConfig.homeAmount.field`) follows the field-level security of the amount that declares it, and the stored base quantity (`unitConfig.baseQuantity.field`) follows the quantity that declares it, as an `expression` field follows the fields it reads. Maintainer ruling of 2026-12-29 (ADR-0144 D5, ADR-0158 U7).

**Who is affected.** A person who is not served the amount or quantity whole: every permission set they hold marks it `readable: false`, they lack a capability its `requiredPermissions` names, it is served to them masked, or it is itself computed from a field they may not read. That person is no longer served the converted value:

- it is absent from records, from the answer of a write and from an expanded reference;
- a filter, sort, group or aggregate that names it is refused with `PERMISSION_DENIED` / 403, so a dashboard widget or a dataset measure that totals it is refused for them;
- it is left out of the object's fields and writable fields as they are served them;
- a stored computed field that reads it follows it in turn.

**The way back is one grant.** To let a permission set's holders read the converted value, grant that set read on the amount or quantity that declares it: delete its `readable: false` row for that field, or grant the capability the field's `requiredPermissions` (or its masking rule's) names. No key turns the rule off.

**What does not change.** The rate field, the factor fields, the currency and unit codes and the document date keep their own field permissions. Hiding only the converted value leaves the amount or quantity readable. A person served the amount or quantity whole reads the converted value, the rate and every total as before. A `summary` roll-up over the converted value answers to the parent field's own permissions. A save by a person who is not served the amount or quantity still stores the right converted value. An object that declares neither key reads and costs as before.

**A public share link follows the same rule** (`@objectstack/types`): where its answer is shaped from the object's declarations alone, because no security service answers, a home amount or base quantity is not served to the link's holder when the amount or quantity that declares it is masked or withheld there. A link shaped by a security service already follows through it.

**`os validate` reads the two keys the same way** (`@objectstack/lint`): `security-rollup-source-unreadable` now reports a roll-up over a home amount or base quantity whose declaring field a permission set hides while the roll-up stays readable, and `form-total-amount-unreadable` counts the declaring field for a line amount that is a converted value. Both stay warnings.

<!-- adr-0087: registered converted-value-follows-source-field-permission -->
