---
'@object-ui/app-shell': patch
---

fix(setup): the platform administrator's missing people count on Setup → Positions gives its own reason

Clause-②: no
Metadata-protocol: none

On Setup → Positions, the platform administrator row shows "—" for its people count, as before, and its tooltip now says why: the platform administrator is a platform operations identity, not a position members of the organization hold, so it is never counted. Before, the tooltip said the caller may not read who holds positions or that no organization was active, which was not true for an administrator who sees every other row's count.

The guest row keeps its own reason, and any other position served without a count still says the count could not be read. No count rule, prop or metadata changed. Nothing to migrate.
