---
'@object-ui/plugin-form': patch
---

feat(plugin-form): an editor picks a `referenceVia` pointer pair's record with one search across objects

Clause-②: no
Metadata-protocol: none

A record form drew an empty pointer pair, such as a task's or a note's primary record (`object_name` + `record_id`, with `record_id` declaring `referenceVia: 'object_name'`), as an empty value an editor could not fill. It now offers a picker: one search box over the records of every searchable object, each result labelled with its object and grouped by it. The results are global search's (the same read the command palette and the search page use), so only records the user can read are offered. Choosing one sets both halves of the pair in one change, the form draws the chosen record, and the save writes both. Clearing a pair now also writes both halves in one change. A read-only form, or a caller who may not edit either half, gets no picker. Every pair an object declares works this way.
