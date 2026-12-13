---
'@objectstack/spec': patch
---

fix(spec): the email template form's Subject row is a single-line input

Clause-②: yes
Metadata-protocol: none

The `email_template` metadata form declared its `subject` row with `widget: 'textarea'`, so Studio's metadata-admin form drew a multi-line box for every subject, empty or short, and accepted line breaks that mail clients do not show as written. The row now declares no widget and renders as a single-line text input. No authorable key or accepted value changes.
