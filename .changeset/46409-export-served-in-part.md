---
"@objectstack/spec": patch
"@objectstack/rest": patch
"@objectstack/cli": patch
---

Clause-②: yes (widening)
Metadata-protocol: none

A package export names each item that it holds only in part. An account that may export a package but may not read every item whole (`setup.access` without `manage_metadata`) is served an action without its code, a skill without its instructions or an app without some menu entries. The export carried such an item and said nothing. Its `leftOut` list now names the item under the new reason `served_in_part`, and `os package export` says that the package is not complete and which account to export with. Nothing of the missing part is shown. An account that reads every item whole gets the same file as before.
