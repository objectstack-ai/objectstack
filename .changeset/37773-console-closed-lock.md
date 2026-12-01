---
'@object-ui/plugin-grid': patch
'@object-ui/plugin-form': patch
'@object-ui/i18n': patch
---

fix(console): a closed record reads as closed, not as in approval, and a save that closes a master writes its lines first

Clause-②: no
Metadata-protocol: none

The record page, the grid and the line grid now ask the data layer's one lock read (`GET /api/v1/data/{object}/{id}/lock`, and `POST /api/v1/data/{object}/locks` for a page of rows) for the edit and delete affordances, and word the reason from its `lockReason`. They no longer ask the approvals lock read for this; the approvals panel keeps its own.

- A closed record (`lockReason: 'closed_state'`, its own state or its master's) shows Edit greyed with "This record is closed, so it can't be changed." and no Delete, for either `lockSource`. A grid cell on a closed row says the same. A record that is closed and also held by an approval reads as closed.
- A record held by an approval behaves as before: its own approval keeps Delete, and a line of a held master does not.
- The answer is read above the caller's field permissions, so a reader who may not see the state field still gets the closed wording without the field or its value.
- A master-detail edit save that sets a closing state on the header (a value its object lists in `closedStates`) writes every line first and the header last, in one batch, so the save is not refused against the record it is closing. A save that does not close keeps the header first.
- New strings `grid.readOnlyReason.closedLocked`, `detail.lockedClosed` and `detail.lockedClosedTooltip` in every console locale.

The grid's lock read is now gated on the `data` route in discovery, not on the approvals service, and makes the same number of requests as before.
