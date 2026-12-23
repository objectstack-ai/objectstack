---
'@object-ui/app-shell': patch
'@object-ui/plugin-form': patch
---

fix(app-shell): a stale save of a record page asks before it overwrites another person's change

Clause-②: yes (widening)
Metadata-protocol: none

When two people edited the same record with **Edit** on its record page, the second save replaced the first person's change and reported success. The second save now opens the Save conflict dialog, with **Keep editing** and **Overwrite**, as the record form's save does.

- The record is checked against the version the page showed when the first field was changed, and each changed or removed line against the version its table read. One stale record or line stops the whole save, and nothing is written.
- **Keep editing** keeps every edit. Leaving with **Cancel** after that reads the page again, so it shows the other person's change.
- A record or line whose object keeps no `updated_at` is saved unchecked, as before.
- `@object-ui/plugin-form` now exports `useOccSave` and `masterDetailBaseRecords`, the guarded save its forms use, for a host that saves a record itself.
