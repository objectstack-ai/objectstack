---
'@object-ui/app-shell': patch
---

fix(console): a position's people count follows member edits, and the guest row says why it has no count

Clause-②: no
Metadata-protocol: none

On a position's page under Setup, adding a member, removing one or ending a delegation early now reads the page's positions again together with the Members tab's rows. The people count in the page header and the count in the 成员 / Members tab label move at once, without a reload, and the tab keeps its active filter and search.

In the positions list, the guest row's "—" in the People column now says why it has no number: guests are visitors who are not signed in, so nobody holds that position by name. Any other position served without a count keeps the reason it gave before (you may not read who holds positions, or no organization is active). Both sentences are in English and Chinese.

No prop or metadata changed. Nothing to migrate.
