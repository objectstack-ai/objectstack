---
'@objectstack/spec': patch
'@objectstack/objectql': patch
'@object-ui/app-shell': patch
'@object-ui/components': patch
'@object-ui/fields': patch
'@object-ui/i18n': patch
'@object-ui/plugin-grid': patch
---

fix(ui): a form says a wrong phone number before it is sent, and an untouched stored value no longer stops a save

Clause-②: yes
Metadata-protocol: none

- A `phone` field is checked in the browser by the pattern the server uses, on a record form, a public form, an inline grid cell and an action's dialog. A wrong number is told under its field on the first submit, together with the form's other errors, in the 11 languages of the console. What the server accepts and refuses has not changed. In an action's dialog the check comes before the action runs, as it does for an email and a web address, so the dialog also refuses a phone parameter that the action's API would take as plain text.
- On an edit form, a stored phone, email or web address that breaks its format no longer stops a save of other fields when nobody changed it. The save leaves it out, and the server does not check it. A changed value is checked as before, and a required field still has to be filled.
- `@objectstack/spec` exports `PHONE_FIELD_VALUE_RE`, from `./data` and `./browser-safe`.
