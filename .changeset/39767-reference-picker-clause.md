---
'@objectstack/lint': patch
---

fix(lint): `field/reference-on-non-reference-type` mentions the record picker only on types where the record page draws one

Clause-②: no
Metadata-protocol: none

The rule refuses a `reference` on a type that links no record. On most types its message also says that the record page edits the field with a record picker, which writes a record id into the field. That clause was also added for eight types where the record page shows no picker. `html` and `richtext` open the multi-line text editor before the page reads `reference`. `password`, `secret`, `vector`, `composite`, `record` and `repeater` have no inline editor on the record page. On these types the message now says only that the key links no record. The rule still fires, at the same severity and path, with the same fix.
