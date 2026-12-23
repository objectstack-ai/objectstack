---
"@object-ui/app-shell": patch
---

Clause-②: no
Metadata-protocol: none

A documentation book whose group names pages can be saved from its form in Studio. The Pages column was a text box that stored a string, so every save was refused with "expected array, received string". Page names are now entered as tags and stored as a list; a string the old box left in a draft is shown as one tag, and the next edit stores the list.

The same holds for every list of rows whose rows hold a list themselves: a form's sections and groups (`fields`), an import mapping's field mappings (`source`, `target`) and a Gantt view's quick filters (`options`). Those rows are now edited one per card instead of in a table, so each column gets the input it has outside a row. Rows without a list column keep the table.
