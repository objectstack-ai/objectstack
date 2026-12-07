---
'@objectstack/lint': patch
---

Clause-②: no
Metadata-protocol: none

The `dataset-member-no-vocabulary` advisory now carries a localized user sentence. Saving a dataset in Studio whose measures or dimensions declare neither synonyms nor a description returns, per member, one short sentence in the request's language (every platform locale) that names the member and its dataset and points at the member's Advanced section, where Synonyms and Description are filled in. The rule id, `message` and `hint` are unchanged; the finding gains `userTextParams` (`dataset`, `member` by stored label else API name, and `kind`), and `DatasetMemberVocabularyFinding` gains the optional `userTextParams` field.
