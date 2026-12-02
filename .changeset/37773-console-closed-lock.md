---
'@object-ui/plugin-grid': patch
'@object-ui/plugin-form': patch
'@object-ui/i18n': patch
---

fix(console): a closed row in a grid reads as closed, not as in approval, and a save that closes a master writes its lines first

Clause-②: no
Metadata-protocol: none

The grid and the line grid now ask the data layer's one lock read (`POST /api/v1/data/{object}/locks`, on the first cell or row selection) for the edit and delete affordances of a row, and word the reason from its `lockReason`. They no longer ask the approvals lock read for this.

- A closed row (`lockReason: 'closed_state'`, its own state or its master's) opens no cell editor, and the cell says "This record is closed, so it can't be changed." Its row menu offers neither Edit nor Delete, for either `lockSource`. A row that is closed and also held by an approval reads as closed.
- A row held by an approval behaves as before: its own approval keeps Delete, and a line of a held master does not.
- The answer is read above the caller's field permissions, so a reader who may not see the state field still gets the closed wording.
- A master-detail edit save that sets a closing state on the header (a value its object lists in `closedStates`) writes every line first and the header last, in one batch, so the save is not refused against the record it is closing. A save that does not close keeps the header first.
- New string `grid.readOnlyReason.closedLocked` in every console locale.

The grid's lock read is gated on the `data` route in discovery, not on the approvals service, and makes the same number of requests as before. The record page is unchanged here.
