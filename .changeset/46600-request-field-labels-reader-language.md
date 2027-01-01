---
"@objectstack/plugin-approvals": patch
---

fix(approvals): the field labels of a request are served in the reader's language

Clause-②: no
Metadata-protocol: none

The approval requests API answers `payload_labels` in the language of the reader, as the object's own metadata is served. The inbox used to name a field in the language the app was written in, for example "Planned Revenue" in a Chinese console. A field with no translation keeps its authored label, and a field that a customization renamed keeps its new name.
