---
'@objectstack/core': patch
---

fix(core): the access-impact answer reports only what the change takes, so "still keeps it through another source" is true

Clause-②: yes
Metadata-protocol: none

- **A permission-set edit** sent to `POST /api/v1/security/access-impact` carries the set whole. The door now works out what the edit takes, cell by cell: what the set gives before and does not give after. Each person's `remaining` lists only those cells, and the keeper counts (`counts.unchangedStillAllowed`, `counts.changedStillAllowed`) count only holders who keep one of them. Before, every cell the set named was treated as taken. A holder of any other set that overlaps the edited one was then listed and counted as keeping what the change took away, even where the edit left those cells alone. For example, hiding one field reported 65 of 66 holders as keeping it, while 59 were unchanged.
- **A position that only gains a set** now takes nothing. Before, a holder whose other set gave the same cells was counted as keeping something the change took.
- **A default-visibility change that does not narrow** (a widening such as `private` to `public_read`, or the current value proposed again) now takes nothing. Before, every holder with View All or Modify All on the object was listed under `remaining` and counted in `counts.unchangedStillAllowed`, so the dialog said some people still had access through another source when nothing was removed. A narrowing to `private` still lists them. A narrowing from `public_read_write` (or `controlled_by_parent`) to `public_read` takes only write on records the person does not own, which View All never gives, so it lists and counts only holders with Modify All.
- `lost`, `gained`, `total` and `counts.unchanged` are unchanged.
