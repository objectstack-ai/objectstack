---
'@object-ui/fields': patch
---

fix(fields): a toggle reads as a switch and a tag reads as it is stored, on the record page and in the list grid

Clause-②: no
Metadata-protocol: none

Who sees it: anyone who reads a `toggle` or a `tags` field on a record page or in a list.

- **Toggle — before:** a `toggle` field read as the same disabled checkbox a `boolean` field reads as, while its form control is a switch. **Now:** it reads as a disabled switch, the control its form draws. A `boolean` keeps the checkbox, an explicit boolean `widget` decides both faces the same way, and a read-only record row still shows the Yes / No word for either type.
- **Tags — before:** a tag with no declared option was humanized on its read face (`alpha` read `Alpha`, `in_progress` read `In Progress`) while its editor listed the stored text. **Now:** it reads as stored, the text its editor lists. A tag that names a declared option still reads as that option's label; `select` / `multiselect` codes keep their humanized words.
