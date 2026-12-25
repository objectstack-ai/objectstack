---
"@object-ui/console": patch
---

fix(console): the audit log can be read on a phone

Clause-②: no
Metadata-protocol: none

On a phone the Object column of the audit log was squeezed until its words broke after every character, and the record and the actor were cut off at the edge. Below 768 px each row now stacks: the object and the action, the record, then who did it and when. The table on a wider screen is unchanged.
