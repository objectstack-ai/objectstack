---
'@objectstack/lint': minor
'@objectstack/spec': minor
---

feat(lint)!: a form refuses a required field in a section shown only to some signed-in users

Clause-②: no (narrowing)
Metadata-protocol: narrowed

<!-- adr-0087: registered form-required-in-gated-section -->

**BREAKING** accept-set narrowing of `os validate`, `os build`, `os lint` and the `form` publish door. A `forms[]` item whose section `visibleWhen` reads the acting user (`current_user`, or its aliases `user`, `ctx.user`, `os.user`) and holds a field its object requires with no default is now refused with the new gating rule `form-required-in-gated-section` (exported as `validateRequiredInGatedSections` / `FORM_REQUIRED_IN_GATED_SECTION` from `@objectstack/lint`); a publish through Studio, REST `/meta` or MCP answers 422 `INVALID_METADATA` naming the field's entry. `FormSchema` is unchanged; a form that published before keeps being served, and only its next publish is judged. No switch restores the old behaviour.

- **Why.** The record save reads no form, so a signed-in user the predicate hides the section from could never submit the form: the save was refused naming a field that was not on their screen. The Studio check that used to catch this stopped running when forms became their own metadata type.
- **Not refused.** A predicate over the record (`record`, `previous`, `parent`, a bare field): state such a requirement as the field's own `requiredWhen` over the same condition, not as a plain `required`, which fails the same way for a record the predicate hides. A predicate reading `app` or `page`, which a form route does not bind (it fails open and shows the section). A required field with a `defaultValue` or a choice option marked `default: true`, a `readonly`, `system` or computed field, a field the form fills through its `defaults` or also places in a section not gated on the user, and a section that takes its members from a field `group`.

Fix, one of: move the field to a section with no predicate on the user; drop the section's `visibleWhen` (to withhold data from some users, declare field-level security on a permission set); give the field a value every submission carries (a `defaultValue`, or an entry in the form's `defaults`); or remove `required` from the field. A `requiredWhen` is no fix: it cannot read the user. `os explain form-required-in-gated-section` prints the rule, and `os migrate meta --from 18` lists the entry `form-required-in-gated-section`.
