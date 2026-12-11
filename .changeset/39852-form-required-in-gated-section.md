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
- **Not refused.** A predicate over the record (`record`, `previous`, `parent`, a bare field), which the field's own `requiredWhen` can restate; a predicate reading `app` or `page`, which a form route does not bind (it fails open and shows the section); a required field with a `defaultValue` or a choice option marked `default: true`; a section that takes its members from a field `group`.

Fix, one of: move the field to a section with no predicate on the user; drop the section's `visibleWhen` (to withhold data by role, declare field-level security on a permission set); or stop the object requiring the field (remove `required`, give it a `defaultValue`, or state the condition as its own `requiredWhen` over the record). `os explain form-required-in-gated-section` prints the rule, and `os migrate meta --from 18` lists the entry `form-required-in-gated-section`.
