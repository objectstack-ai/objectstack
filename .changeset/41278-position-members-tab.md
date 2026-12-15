---
'@object-ui/app-shell': patch
---

feat(app-shell): a position's Members tab replaces the Position holders page

Clause-②: no
Metadata-protocol: none

A position's page in Setup gets a Members tab (成员) that lists who holds the position, and the separate Position holders page now opens that tab.

- **Filters and search.** Four filters with counts: current (当前有效, which includes rows that start on a later day and show their start date), ending in 30 days (30 天内到期), delegation (代理) and ended (已结束). A search box matches name, email and department.
- **Each row.** The person, their validity (长期, or the last day with the days left), their department (their own, or the department pinned for this position), a note, and who added the row and when. A delegation row is marked 代理 and names who it covers.
- **Adding people.** Add members (添加成员) opens a dialog. You pick people of the active organization who do not hold the position yet, then choose:
  - how long they hold it: open-ended, or until the end of a chosen day in the organization's time zone;
  - their department: their own, or a pinned one;
  - an optional note.
- **Removing.** A current holder can be removed (移除), which deletes the row as before. A delegation row can only be ended early (提前结束). Ended rows have no action.
- **Who can write.** Add and remove appear only when the signed-in user may create or delete position rows. A delegated admin sees them only for positions and departments in their scope. This does not depend on whether the user may edit positions themselves. Everyone else reads the tab with no write controls and one line saying they can view the members but not add or remove them.

For an admin who can open Studio (`studio.access`), the old Position holders address and its `?position=` deep link open the position's Members tab. A Setup admin without `studio.access` keeps the old Position holders page and still manages holders there, because the position page asks for that capability. On a phone the list is drawn as cards. The holder rows are read and written through the existing data routes: no server route, schema or authorization rule changes.
