---
'@objectstack/runtime': minor
'@objectstack/spec': minor
'@object-ui/app-shell': patch
---

feat(setup): an admin keeps an access adjustment after an app upgrade, and its notices leave the Upgrade Notices page

Clause-②: yes (widening)
Metadata-protocol: added

**Keep my settings** (保持我的设置) on Setup → Upgrade Notices keeps a whole adjustment (an object's default visibility, a permission set, or a position) as it is in force, after a confirmation. No value changes; the row is recorded under the app's installed version (`basedOn`). Its notices then leave the page and the banners, while the boot report and the next upgrade plan still list them. The button shows only when every notice of the row is about a value in force; a row with an orphan or unreadable cell is cleaned up first.

- `GET /security/access-adjustment-findings`: each finding carries its row's `basedOn` when the row records one.
- `PUT /security/object-default-visibility/:object` accepts `{ acknowledge: true }`, which keeps the stored value under the app's current version. It is refused when nothing is stored, or beside `sharingModel` / `confirmWidening`.
- `PUT /security/permission-sets/:name/adjustment` accepts `acknowledge: true` (`PermissionSetAdjustmentRequestSchema.acknowledge`) with the set as it is in force. The adjustment is written again under the app's current version; content that differs from the set in force is refused.
- `PUT /security/positions/:name/adjustment`: saving the same difference on a row based on an earlier version now writes it again under the current version (`saved`, not `unchanged`).
