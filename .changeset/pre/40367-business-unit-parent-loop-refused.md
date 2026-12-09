---
'@objectstack/plugin-sharing': patch
'@objectstack/platform-objects': patch
---

fix(plugin-sharing)!: a business-unit parent change that would make a unit its own ancestor is refused

Clause-②: no (narrowing)
Metadata-protocol: none

<!-- adr-0087: not-required (no-migration-prescription) plugin-sharing registers one `beforeInsert` and one `beforeUpdate` hook on `sys_business_unit` that refuse a `parent_business_unit_id` naming the unit itself or a unit below it, and the help text of that one shipped field says so. No spec key, authorable spelling, export, type or stored shape is added, removed or renamed, and no stored row or column is read or rewritten, so `objectstack migrate meta` has nothing to rewrite. What narrows is the accept set of one write: a parent change that closes a loop is refused where it was accepted. The other categories are closed on facts: both packages publish (not unpublished); no ADR-0087 id covers this field (not already-registered or registered); and the change is a runtime hook plus help text on a shipped object, not an interface, a type, a member or an export (not runtime-interface-only, type-surface-only, runtime-export-retired or runtime-member-retyped). -->

**BREAKING** (a write that sets a business unit's parent to the unit itself or to a unit below it is refused). It ships as `patch`: this is not a metadata-protocol change (`Metadata-protocol: none`).

Who sees it: an administrator moving business units in Setup, and any writer of `sys_business_unit` (REST by id, the bulk routes, import, MCP, flows, seeds loaded after boot).

- **FROM:** `parent_business_unit_id` was not checked on write. A parent change that made a unit its own ancestor (the unit itself as parent, or one of its descendants) answered `200` and was saved. The units of that loop were reachable from no top-level unit, so "this unit and the units under it" sharing anchored above them, department approvers, a delegated administrator's subtree and the Setup org chart all stopped reaching them, with no error.
- **TO:** such a write answers `400 VALIDATION_FAILED`, one field error on `parent_business_unit_id` (code `invalid_value`) that says which unit sits below which, and the stored tree is left unchanged. Every write shape is judged: an update by id, a predicate (bulk) update that gives several units one parent (refused when that parent sits below any of them, nothing written), a single insert naming its own id as parent, and a batch insert whose new units name each other (judged row by row in the order given, none written). Separate by-id writes in one batch or transaction are judged in the order written, each against the tree the earlier ones left. A parent id sent as a JSON number is judged as its string form; any other parent value that is not an id (an object, a boolean, an array, a non-finite number) answers the same `400`, because where it would put the unit cannot be judged. The field's help now says the parent cannot be the unit itself or a unit below it.
- **Unchanged:** a re-parent that keeps the tree a tree saves as before, as does leaving the parent empty. An update that re-sends the parent already stored is not judged, so a unit caught in a loop saved before this release can still be edited, and moving it out of the loop is judged normally; loops already stored are not reported or repaired. The walk stops at a unit in another organization. The check takes no lock: two concurrent writes in separate transactions are each judged against the tree they read, so together they can still close a loop.
- **Fix:** re-parent from the top down: choose a parent that is not the unit itself and not below it, or leave the parent empty. To break a loop already stored, write the move that takes one of its units out of the loop first.
