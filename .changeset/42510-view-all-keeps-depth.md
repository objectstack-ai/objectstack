---
'@object-ui/app-shell': patch
---

fix(setup): unticking View All or Modify All brings back the record depth the row had

Clause-②: no
Metadata-protocol: none

In Setup, permission sets, ticking View All on an object still drops its read depth, and ticking Modify All still drops its write depth (the schema refuses a depth beside them), so a save while ticked carries none. Unticking the box in the same edit now brings back the depth the row had before it was ticked. Before, the depth was lost, so a save after the untick stored no depth and holders fell back to the object's default. A reload forgets the dropped depth, as before. No metadata changed. Nothing to migrate.
