---
'@objectstack/runtime': patch
'@objectstack/platform-objects': patch
'@object-ui/app-shell': patch
---

feat(setup): an admin sees what an app upgrade changed under the organization's access adjustments, and acts on it from one page

Clause-②: yes
Metadata-protocol: none

Setup gains **Upgrade Notices** (应用升级提示), under Access Overview. It reads `GET /security/access-adjustment-findings` and lists each finding in a sentence an admin can act on. The two fail-open classes come first under "needs your attention"; the rest are grouped by app.

- **Adopt the app's new value** (wider or narrower than the app): the cell goes back to the app's value through the door that owns the row. Adopting a value narrower than the app asks for confirmation first.
- **Clean up** (equal to the app, or harmless where the app dropped the item): the stale adjustment is removed.
- **Move to the new name** (a position adjustment whose position the app renamed): the lists are written under the new name, then the old row is removed.
- **Delete the adjustment** (an unreadable row).

A permission set's page shows a banner when it has a finding, and an Access Overview row links to its notices.

The three adjustment doors now remove an orphan adjustment on the clearing request instead of answering `404` or `400`:

- `PUT /security/positions/:name/adjustment` with an empty difference, when the app no longer ships the position.
- `PUT /security/permission-sets/:name/adjustment` with a set that grants nothing, when the app no longer ships the set.
- `PUT /security/object-default-visibility/:object` with `sharingModel: null`, when the object's default is no longer adjustable but a stored value is left.
