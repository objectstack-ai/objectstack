---
'@object-ui/app-shell': patch
---

fix(setup): re-adding a person's ended personal exception is one atomic request

Clause-②: no
Metadata-protocol: none

On a permission set's usage tab, adding a personal exception for a person whose earlier exception has ended now sends one atomic batch: it removes the ended row and writes the new one, and either both happen or neither does. Before, Setup sent two requests, a delete and then a create, so a refused create left the person with no row at all, and the old end date, reason and granter were gone from the table. Position members are re-added the same way. A refused re-add now says that nothing was changed and the ended exception is kept as it was. The removed row's values stay in the audit log's delete entry. No metadata changed. Nothing to migrate.
