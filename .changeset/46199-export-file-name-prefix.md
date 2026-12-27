---
'@objectstack/rest': patch
'@objectstack/client': patch
---

feat(rest): an export by address can say what its file is called

Clause-②: yes
Metadata-protocol: none

`GET /data/:object/export` and `POST /data/:object/export` take an optional `fileNamePrefix`, and `client.data.export()` takes the same option. It is the first part of the file's name, in the place of the object's label; the time stamp and the ending stay. Two exports of one object can now be told apart: `?fileNamePrefix=Bills%202026-11` arrives as `Bills 2026-11-20261127-093017.csv` instead of `Invoice line-20261127-093017.csv`. It is the word `exportOptions` of a list view and of a report already use.

- The text is cleaned as the label is: a character a file name cannot hold becomes `_`, and at most 80 characters are kept. A name that leaves nothing usable gives way to the label. A name given twice is refused with `400 VALIDATION_ERROR`.
- It names the import template (`template=true`) as well.
- Without it, a file is named as before.

Fixed on the way: an object whose label holds an emoji exactly at the 80th character could not be exported (`500`). The half that the cut left is now dropped.
