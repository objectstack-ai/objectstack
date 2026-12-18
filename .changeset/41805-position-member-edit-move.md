---
'@object-ui/app-shell': patch
---

feat(console): edit a position member in place, and move a person to another position in one all-or-nothing request

Clause-②: no
Metadata-protocol: none

On Setup's position page, the Members tab now lets an administrator change a member row in place. A current row that is not a delegation offers Edit (its end date, department and note), Move to another position, and Remove. An ended row offers Add again.

- Edit writes one update of the columns that changed, so the row keeps its id, who added it and when.
- Move is one request: the person's row of this position is removed and their row of the new position is written, or nothing changes. Before, a move was a remove and a separate add, and a failure between the two left the person in neither position. If the server refuses either step, the dialog says which step was refused, in the server's words.
- Adding a person whose row has ended, from Add again or from Add members, is one request too: the ended row is replaced by the fresh one, or nothing changes.

The server judges each step on its own, as before: a delegated administrator can only change and move rows inside their own departments and positions. Edit is not offered to an organization administrator, whose right is to add and remove members, never to edit a row in place; Move and Add again stay available to them. Delegation rows still offer only End early. No metadata changed. Nothing to migrate.
