---
'@object-ui/plugin-grid': patch
'@object-ui/i18n': patch
'@object-ui/types': patch
---

fix(ui): the import dialog says in the user's language that a background import was interrupted

Clause-②: yes
Metadata-protocol: none

A background import that a server restart cuts off ends `failed` with `code: 'IMPORT_JOB_INTERRUPTED'`. The import dialog showed the server's English sentence in every language. It now shows its own, in all 11 languages: the import was interrupted, at least how many of its rows were processed, and that the rows written so far stay. When the dialog's History list offers Undo for that import, a second sentence says that the import can be undone and how.

- The sentence now also stands above the failed rows of such an import, which said nothing about the interruption before.
- A failed job with no `code`, or with another one, shows its `error` as before.
- **`@object-ui/types`**: `ImportJobProgressInfo` declares `code`, which the server already sent.
- **`@object-ui/i18n`**: two new keys, `grid.import.importInterrupted` and `grid.import.importInterruptedUndo`.
