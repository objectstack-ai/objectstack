---
'@objectstack/platform-objects': patch
---

docs(identity): Create Key says how to connect an outside system without a person's key

Clause-②: no
Metadata-protocol: none

Who sees it: anyone creating an API key, in Setup or in the Account app, in every shipped language.

- **Before:** the Create Key dialog said only that the key acts as you, with your access. An administrator wiring up a first integration (an ERP sync, say) saw no other path, so the outside system got the administrator's whole reach and broke when that person left.
- **Now:** the same description adds one sentence: for a system that must keep working without you, create a user for it holding only the permission sets it needs, and create the key while signed in as that user. The permissions guide gains a "Connecting an outside system" section with the steps.
- Nothing about keys changes: a key is still created by its owner for themselves, acts exactly as that owner, and cannot be narrowed.
