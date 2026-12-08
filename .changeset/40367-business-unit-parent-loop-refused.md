---
'@objectstack/plugin-sharing': patch
'@objectstack/platform-objects': patch
---

fix(plugin-sharing): a business-unit parent change that would make a unit its own ancestor is refused

Clause-②: no
Metadata-protocol: none

Who sees it: an administrator moving business units in Setup, and any writer of `sys_business_unit` (REST by id, the bulk routes, import, MCP, flows, seeds).

- **Before:** `parent_business_unit_id` was not checked on write. Setting a unit's parent to itself, or to a unit below it, was saved. The units of that loop were reachable from no top-level unit, so "this unit and the units under it" sharing anchored above them, department approvers, a delegated administrator's subtree and the Setup org chart all stopped reaching them, with no error.
- **Now:** such a write is refused with `400 VALIDATION_FAILED`, one field error on `parent_business_unit_id` (`invalid_value`) that says which unit sits below which. Every write shape is judged: an update by id, a predicate (bulk) update that gives several units one parent (refused when that parent sits below any of them, nothing written), a single insert naming its own id as parent, and a batch insert whose new units name each other (judged row by row in the order given, none written). Separate by-id writes in one batch or transaction are judged in the order written, each against the tree the earlier ones left: write the move that breaks a loop first.
- An update that re-sends the parent already stored is not judged, so a unit caught in a loop saved before this release can still be edited, and moving it out of the loop is judged normally. Loops already stored are not reported or repaired.
- The field's help now says the parent cannot be the unit itself or a unit below it.
