---
'@object-ui/console': patch
---

fix(console): a form page opens the next record after a save

Clause-②: no
Metadata-protocol: none

- After a save that ended in "Thank you!" or "Redirecting…", opening another record of the same form in the same tab kept showing that message. The form of the new record is now drawn.
- A redirect still waiting for its delay no longer takes a person away from the record they have opened since.
- A wizard form starts the next record from its first step.
