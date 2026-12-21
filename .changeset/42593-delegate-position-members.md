---
'@object-ui/app-shell': patch
---

fix(setup): a delegated administrator adds and changes position members only inside their own departments

On Setup → Positions → Members, a delegated administrator now picks a department they manage when adding or editing a member. "Follow the person" is no longer offered, because the server refuses an assignment with no department for them. With one department it is picked for them. Rows anchored outside their departments, or anchored nowhere, no longer show Edit, Move or Remove, since only an administrator of the whole organization may change those. A refusal for the caller's authority is said in the page's language with the server's sentence after it, and a person not yet a member is named by name, not by user id.
