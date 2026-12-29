---
"@objectstack/lint": patch
---

Clause-②: no
Metadata-protocol: none

The warning on a page field that a save writes its lines by now says what happens. When `relationshipField` of an `object-master-detail-form` detail entry on a form that creates, `totalField` of such an entry, or `totalField` of a `record:line_items` panel, names a field the object does not have, people can open the block, but saving it with lines in it fails. Until now the sentence returned with the page save (`userMessage`) said only that the setting does not work. It now says that the block opens and cannot be saved once it holds lines, in every platform language, and `os validate` and `os explain page-field-unknown` say the same.

The finding is still the warning `page-field-unknown`: it refuses no save, and its severity and path are unchanged. Its `userTextParams` carry one more key on these three settings, `consequence: 'unsaved'`, which selects the sentence.
