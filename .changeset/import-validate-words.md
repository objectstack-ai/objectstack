---
'@object-ui/i18n': patch
'@object-ui/plugin-grid': patch
---

fix(ui): the import dialog no longer calls rows valid that the app can still refuse

Clause-②: no
Metadata-protocol: none

- **What you see:** beside "Validate data", the import dialog now says that it checks every row
  against the fields and the validation rules, and that the app's other rules can still refuse a
  row during the import. The result says how many rows passed this check, and no longer that they
  are valid. For a file whose rows make up documents, the counts below it are headed "What to
  expect from the import". All languages of the console say the same.
- **What stays:** the check itself is unchanged.
