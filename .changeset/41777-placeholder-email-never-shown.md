---
'@object-ui/fields': patch
'@object-ui/components': patch
'@object-ui/plugin-detail': patch
'@objectstack/platform-objects': patch
---

fix(fields): a placeholder email address is never shown; Setup's user list shows the principal kind

Clause-②: yes
Metadata-protocol: none

A user with no real email address (a phone-only person, or an AI service account) is stored with a placeholder address on the reserved domain `placeholder.invalid`. The email faces of `@object-ui/fields` no longer draw it, for any object and any field of type `email`:

- **Read cell** (lists, the record page and its highlights): a placeholder address draws as an empty value, with no mailto link and no copy button.
- **Form widget**: read-only, it draws as an empty value; editable, the box is empty. Only what the user types is written, so a form that leaves the field alone saves the stored address unchanged.
- **Display-name fallback**: a record named by nothing but a placeholder email is not named by it.
- **Hover tooltips**: the grid's cell tooltip and the record header highlight's tooltip carry no placeholder address.

The test is `isPlaceholderEmail`, now exported by `@object-ui/components` (with `PLACEHOLDER_EMAIL_DOMAIN`), so the grid, the fields and the record header all read the one rule.

Setup's user list (`sys_user`'s `all_users` view) now carries the `principal_kind` column (Person / AI Service Account), so an AI service account is told apart from a person. Its identity source still reads "Local Account".

The stored values are not changed.
