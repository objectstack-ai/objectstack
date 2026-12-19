---
'@objectstack/plugin-approvals': patch
---

fix(plugin-approvals): an out-of-office delegation's title names the two people, not their user ids

Clause-②: no
Metadata-protocol: none

An out-of-office delegation's record title now names the two people ("Alice Liddell → Bob Kinney") instead of joining their raw user ids, in the record header, the create toast, the activity line and the phone card. Each side reads the user's name, or their email where the name is blank, one hop through the lookup and as the reader: a user the reader may not read leaves the title empty, never an id.
