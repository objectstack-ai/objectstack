---
'@object-ui/types': minor
'@object-ui/core': minor
'@object-ui/app-shell': minor
---

feat(ui): a `row-table` row action shows the sentence its answer carries with `resultMessage`

Clause-②: yes (widening)
Metadata-protocol: added

An `api` row action takes `resultMessage`, a dotted path into the endpoint's answer, such as `resultMessage: 'adminAccessNote'`. The path is rooted where a `successMessage` hole's `result` is: inside the `data` of a `{ success, data }` answer. When a 2xx answer carries a string there, the success toast shows it, as plain text and exactly as the server sent it. When it carries none, or a blank or a value that is not a string, the toast says `successMessage`, else the line naming the action's `label`, as before. A refusal shows the server's sentence as before.

A path that is not dotted segments, and `resultMessage` on a `url` action, are refused by the zod arm and by the block's error panel.

`@object-ui/core`: the action runner's `toast` options take `answerPath`, the path the block hands it.
