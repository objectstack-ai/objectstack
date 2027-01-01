---
"@object-ui/app-shell": patch
---

Clause-②: no
Metadata-protocol: none

**A locked record no longer offers an owner or company change that the server refuses.** On the page of a record closed by `closedStates`, or held by an approval that locks it, *Change Owner*, *Move to Another Company* and *Claim* stayed live. The dialog opened, and the save ended in `409 RECORD_LOCKED`. They are now drawn disabled, with the reason the page already gives for *Edit*, or for the approval. A record that is not locked, or is under an approval that does not lock it, is unchanged.
