---
'@object-ui/app-shell': patch
---

fix(app-shell): the access overview names editing when a default visibility widens from "everyone can see" to "everyone can see and edit"

Clause-②: no

Metadata-protocol: none

In Setup → Access overview, widening an object's default visibility from `public_read` to `public_read_write` was described as a widening of seeing: the confirm checkbox read "more members will see these records" and the restore link read "members will see more records", while every member already saw every record and the change was to editing. Both now say "more members can edit these records" for that pair, in English and Chinese. Every other widening (`private` to either public value) keeps the wording about seeing. When the confirm is shown only because the chosen value is wider than the app's own default, its wording is judged against the app's value.
