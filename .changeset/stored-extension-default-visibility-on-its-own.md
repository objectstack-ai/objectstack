---
'@objectstack/metadata-protocol': patch
'@objectstack/plugin-security': patch
---

fix(metadata-protocol): the default visibility in a stored object extension row is judged on its own

Clause-②: no
Metadata-protocol: none

The default visibility (`sharingModel`) an administrator sets for an app's object is stored in the `object_extension` row of the app's paired `.custom` package, beside the customer's own fields and arrangement. It now follows its own rule wherever stored rows are loaded: a readable value stays in force as the customer set it, tighter or wider than the app's, and a value that cannot be read serves the object owner-only (`private`) until the row is corrected (ADR-0168 D4.7). Setup shows, changes and restores the value as before.

Unchanged: a row's fields and arrangement are still accepted or refused as one declaration, none served alone, and saving a row is checked as before.

The log line naming a stored row that is not registered now also says which default visibility is in force. The access upgrade report names each such object with the customer's value (`keptDefaultVisibility`, present only when there is one). To clear it, correct the row in Studio.
