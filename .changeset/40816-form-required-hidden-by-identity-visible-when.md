---
'@objectstack/lint': minor
'@objectstack/spec': minor
---

feat(lint)!: a form refuses a required field behind its own entry's predicate on the signed-in user

Clause-②: no (narrowing)
Metadata-protocol: narrowed

<!-- adr-0087: registered form-required-hidden-by-identity-visible-when -->

**BREAKING** accept-set narrowing of `os validate`, `os build`, `os lint` and the `form` publish door. The gating rule `form-required-in-gated-section` already refused a field its object requires with no default inside a form section whose `visibleWhen` reads the acting user. It now refuses the same field when the section member that places it is written `{ field, visibleWhen }` and that entry's own predicate reads the acting user (`current_user`, or its aliases `user`, `ctx.user`, `os.user`); a publish through Studio, REST `/meta` or MCP answers 422 `INVALID_METADATA` naming the entry. Such an entry also no longer counts as placing the field where every user can fill it, so a required field in a user-gated section that the form places elsewhere only behind a user-gated entry is refused too. `FormSchema` is unchanged; a form that published before keeps being served, and only its next publish is judged. No CLI switch restores the old behaviour; at the publish door only `OS_ALLOW_UNLINTED_METADATA_WRITES=1` does, the operator escape hatch that turns this refusal, like every gating rule's, into a logged warning.

- **Why.** The console evaluates an entry's `visibleWhen` with the same signed-in scope as a section's, and the record save reads no form, so a user the entry's predicate hides the field from could never submit the form: the save was refused naming a field that was not on their screen.
- **Not refused.** An entry predicate over the record (`record`, `previous`, `parent`), or one reading `app` or `page`, which a form route does not bind. The rule's other exemptions are unchanged: a field with a `defaultValue` or a choice option marked `default: true`, a `readonly`, `system` or computed field, and a field the form fills through its `defaults` or also places with no predicate on the user.

Fix, one of: drop the entry's `visibleWhen` (to withhold data from some users, declare field-level security on a permission set); give the field a value every submission carries (a `defaultValue`, or an entry in the form's `defaults`); or remove `required` from the field. A `requiredWhen` is no fix: it cannot read the user. `os explain form-required-in-gated-section` prints the rule, and `os migrate meta --from 18` lists the entry `form-required-hidden-by-identity-visible-when`.
