---
'@objectstack/plugin-sharing': patch
---

fix(plugin-sharing): a sharing rule that shares with a queue of another package gives its access back when that package is there again

Clause-②: no
Metadata-protocol: none

An app can declare a sharing rule that shares records with a queue another package declares. If the server started once without that package, the members of the queue lost what the rule gives them, which is right. But when the package was back at a later start, they still saw none of those records, until somebody had the rule evaluated again. The same happened where the first start of all was without the package. Now the start that finds the queue again gives its members what the rule declares, in the background after the server begins to listen.

- A start without the package withdraws the access of the queue's members before the server listens, as before.
- A rule whose queue is there costs a start nothing more, and no such rule is computed again because of this release.
- A rule that names a queue no package declares is computed once at the first start without the queue, and once more when the queue comes. The starts between do not read its records.

**What an affected deployment has to do:** if the queue's package is already back and the members still do not see the records, have the sharing rule evaluated once: `POST /api/v1/sharing/rules/RULE_NAME/evaluate`, as a platform operator. This release does not find such a rule by itself. If the package is still away, nothing has to be done.
