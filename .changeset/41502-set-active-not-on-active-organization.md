---
'@objectstack/platform-objects': patch
---

fix(platform-objects): Set Active is no longer offered on the organization that is already active

Clause-②: no
Metadata-protocol: none

The record page of the organization you are working in showed a **Set Active** button that changed nothing. The action now declares a visibility rule that compares the record with the caller's active organization, so the button shows only on the other organizations, and on every organization when none is active. On a deployment with one organization the action stays hidden, as before. **Leave Organization** stays in the record page's ⋯ menu: it is now declared for that menu, so it does not become a header button when Set Active is absent.
