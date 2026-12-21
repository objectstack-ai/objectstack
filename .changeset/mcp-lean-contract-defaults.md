---
'@objectstack/runtime': patch
---

Clause-②: yes (widening)
Metadata-protocol: none

The MCP authoring lean contract (`list_metadata_items` with `contract: true`) now carries each property's `default` in its descriptor. The served schema lists every defaulted key under `required` (it is the output derivation, and the parse always fills such a key), so an AI client reading the lean form was told that keys such as a validation rule's `events`, `priority` and `severity` are mandatory with no sign they default. The `required` list is unchanged; the new `default` field tells the client it may leave the key out. `/meta/types` is unchanged.
