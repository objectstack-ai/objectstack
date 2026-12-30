---
'@objectstack/plugin-security': minor
'@objectstack/lint': minor
'@objectstack/types': minor
'@objectstack/spec': patch
---

feat(plugin-security)!: a home amount and a base quantity follow the field permission of their source

Clause-②: no (narrowing)
Metadata-protocol: semantic — no key and no accepted value changes, but an unchanged `currencyConfig.homeAmount` or `unitConfig.baseQuantity` now has its stored result served by the field permissions of the amount or quantity that declares it.

**BREAKING: a behaviour change for every app that declares `homeAmount` or `baseQuantity` and restricts who reads the declaring field.** The stored home amount (`currencyConfig.homeAmount.field`) follows the field-level security of the amount that declares it, and the stored base quantity (`unitConfig.baseQuantity.field`) follows the quantity that declares it, as an `expression` field follows the fields it reads. The maintainer ruled this for the home amount on 2026-12-29 (ADR-0144 D5); the question named amounts only. The base quantity half is the security seat's extension of the same rule (ADR-0158 U7): it was not ruled separately, and it was approved with this change.

**Who is affected.** A person who is not served the amount or quantity whole. Any one of these is enough:

- a permission set they hold marks it `readable: false`, and no other set of theirs opens it (a row of its own for the field with `readable: true`, or `viewAllFields` on the object). One set that hides it is enough; a set that says nothing about the field does not open it;
- they lack a capability its `requiredPermissions` names;
- it is served to them masked: it declares a `maskingRule`, and either they lack a capability its `requiredPermissions` names or it declares no `requiredPermissions` at all;
- it is itself computed from a field they may not read.

That person is no longer served the converted value:

- it is absent from records, from the answer of a write and from an expanded reference;
- a filter, sort, group or aggregate that names it is refused with `PERMISSION_DENIED` / 403, so a dashboard widget or a dataset measure that totals it is refused for them. The refusal names the converted field; the grant belongs on the amount or quantity;
- it is left out of the object's fields and writable fields as they are served them;
- **a save that names it is refused** with `PERMISSION_DENIED` / 403, and `details.forbiddenFields` names it. Before, such a save was accepted and the value ignored, because the engine stores its own conversion. Leave the converted field out of the payload or the import file; the same save without it is accepted;
- a stored computed field that reads it follows it in turn.

**The way back is one grant, except for a mask with no gate.** To let a permission set's holders read the converted value, let them read the amount or quantity that declares it, whole: delete the set's `readable: false` row for that field, or grant the capability the field's `requiredPermissions` names. No key turns the rule off.

**A mask with no gate hides the converted value from everyone.** An amount or quantity that declares a `maskingRule` and no `requiredPermissions` is served masked to every caller, administrators included. Its converted value is therefore served to nobody (only system context reads it), and no grant brings it back. Either give the field `requiredPermissions`, whose holders then read the amount whole and the converted value with it, or take the `maskingRule` off. `os validate` does not report this case: look for a `maskingRule` on every field that declares `homeAmount` or `baseQuantity`.

**What does not change.** The rate field, the factor fields, the currency and unit codes and the document date keep their own field permissions. Hiding only the converted value leaves the amount or quantity readable. A person served the amount or quantity whole reads the converted value, the rate and every total as before. A `summary` roll-up over the converted value answers to the parent field's own permissions. A save by a person who is not served the amount or quantity, and that does not name the converted value, still stores the right converted value. An object that declares neither key reads and costs as before.

**A public share link follows the same rule** (`@objectstack/types`): where its answer is shaped from the object's declarations alone, because no security service answers, a home amount or base quantity is not served to the link's holder when the amount or quantity that declares it is masked or withheld there. A link shaped by a security service already follows through it.

**`os validate` reads the two keys for what a permission set decides** (`@objectstack/lint`): `security-rollup-source-unreadable` now reports a roll-up over a home amount or base quantity whose declaring field a permission set hides (a `readable: false` row, or a capability the set lacks) while the roll-up stays readable, and `form-total-amount-unreadable` counts the declaring field for a line amount that is a converted value. Both stay warnings. Neither reports a declaring field that is masked with no gate (above). The hint of `form-total-several-currencies` now says that the rate field needs the same field permissions as the amount, and that the home amount follows by itself.

<!-- adr-0087: registered converted-value-follows-source-field-permission -->
