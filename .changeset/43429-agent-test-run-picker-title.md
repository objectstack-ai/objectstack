---
'@object-ui/app-shell': patch
---

fix(studio): choosing a record on an agent's Test run tab shows each record's title

Clause-②: no
Metadata-protocol: none

On an agent's Test run tab, "Choose…" listed blank rows under a "NAME" header when the object had no field called `name`, for example a ticket whose title field is "Subject". The list now shows each record's title under that field's own label, with a few more of the object's columns beside it. Where the object has no title field, or its title is a field the agent itself fills in, the record ID is shown too, so the rows can be told apart. An object whose title field is `name` looks as it did before.
