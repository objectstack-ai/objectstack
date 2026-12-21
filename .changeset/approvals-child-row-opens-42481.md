---
'@object-ui/app-shell': patch
---

fix(console): a child row on an approval request opens to read

Clause-②: no
Metadata-protocol: none

On an approval request, the submitted record's child tables (a quote's line items, say) now open a row when it is clicked: the row's fields appear in a read-only side sheet over the request, read in full and laid out in the child object's default record page sections, with the approver's field permissions applied. The sheet has no edit, delete or action, and closing it leaves the request where it was. This works on both places that show the submitted record: the inbox's Approvals tab and the request page.

Before, clicking a child row did nothing there, though the same row opened on the parent record's own page, so an approver had to leave the request to read a line they were deciding on. No metadata changed. Nothing to migrate.
