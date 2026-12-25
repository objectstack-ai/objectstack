---
'@object-ui/app-shell': patch
---

feat(app-shell): Studio's Access pages carry every tool of a permission set or position

Clause-②: yes (widening)
Metadata-protocol: none

In Studio, a permission set or a position opened from the **Access** menu now has the tools it had only when opened from **All types**:

- **Referenced by**, **History** (with the audit log) and **Source** tabs, ‹ › to the next item, and a review of the pending draft, which a `?review=1` link opens too. A draft the AI assistant left is said to be one.
- On a permission set: **Explain access**; **New similar** on a read-only package; the package's suggested audiences; shortcuts that set a whole object row or all of its fields; a filter over the objects; record rules written as expressions, with a test run; and a field's row condition (**When (edit)**).
- On a position: **Delete**.

What these tools edit is saved as a draft and takes effect when the package is published. Rolling back in History and deleting a position do not wait for that, and their question now says so. Deciding on a suggested audience also takes effect at once, and **New similar** stores its copy as before.

Where the platform operator defines permission sets and positions for every organization, the pages are read-only for everyone else and say why.

A new or changed record rule or row condition that does not parse, or a rule with no name, holds the save and says why.
