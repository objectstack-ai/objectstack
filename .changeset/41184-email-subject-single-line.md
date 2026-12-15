---
'@objectstack/spec': patch
---

fix(spec): the email template form declares its subject a single-line text row, so Studio keeps it a one-line input at any length

Clause-②: no
Metadata-protocol: none

The `email_template` metadata form's Subject row now declares `type: 'text'`. Studio's metadata form turns a string row that declares nothing into a multi-line box once the value is longer than 80 characters, so a long subject opened a textarea that accepted line breaks mail clients do not show as written. A row that declares a single-line type stays an input at any length; a stored subject that already holds a line break still opens in a textarea, so editing it cannot drop the break. No key, value or schema changes: this is the form layout only.
