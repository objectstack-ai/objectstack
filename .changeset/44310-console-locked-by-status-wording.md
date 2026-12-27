---
'@object-ui/i18n': patch
'@object-ui/app-shell': patch
'@object-ui/plugin-form': patch
'@object-ui/plugin-grid': patch
---

fix(console): a record locked by its status is labelled "Locked" and no longer "Closed"

Clause-②: no
Metadata-protocol: none

An object that declares `closedStates` can lock a document in any status, such as a confirmed order. The Console labelled that record "Closed", which people read as a status it does not have. The label now says "Locked". Its tooltip, the greyed Edit, the notice on an edit form and the reason a list cell gives all say that the record can't be changed or deleted in its current status, as the server's refusal does. All eleven languages are changed. The translation keys (`detail.lockedClosed`, `detail.lockedClosedTooltip`, `grid.readOnlyReason.closedLocked`) keep their names, so a deployment's own translation of them still wins.
