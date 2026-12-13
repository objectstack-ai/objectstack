---
'@objectstack/spec': patch
---

fix(spec): the email template form's Subject row no longer declares a textarea

Clause-②: no
Metadata-protocol: none

The `email_template` metadata form declared its `subject` row with `widget: 'textarea'`, so Studio's metadata-admin form drew a multi-line box for every subject, empty or short, and accepted line breaks that mail clients do not show as written. The row now declares no widget: an empty or short subject renders as a one-line text input. A subject over 80 characters still opens a multi-line box, because the metadata-admin form picks a textarea from the value's length when a row declares no widget; that stays until the renderer honours a one-line row. No authorable key or accepted value changes.
