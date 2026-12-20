---
'@objectstack/spec': minor
'@objectstack/core': minor
'@objectstack/runtime': minor
'@objectstack/plugin-security': minor
---

feat(security): see who a proposed access change would affect before saving it, and see which organization adjustment shaped an explain answer

Clause-②: yes — additive explain output and a new public read door widen the public surface
Metadata-protocol: added

- **New read door `POST /api/v1/security/access-impact`.** The body names exactly one proposed change: a `positionExtension` body (sets added to or removed from a position), a `permissionSet` with its edited whole content (the same body `PUT /security/permission-sets/:name/adjustment` takes), or a `sharingModel` for one object. The answer lists the people the change would touch: `total`, a page of `people` (default 50, at most 200, `offset` for the next page, `truncated` when more remain), and per person the operations, fields, apps and system permissions they would lose or gain, plus the other sources that still grant what they keep. `counts` gives `holders`, `unchanged`, `unchangedStillAllowed` (unchanged holders who still hold something the change takes from the changed source, through another source; a subset of `unchanged`) and `changedStillAllowed` (changed holders who keep part or all of what the change takes from the changed source, through another source; a subset of `total`). `notices` names linked effects: a sharing rule that shares with the position while the change removes its read, a delegated admin who can still hand the set out, external members among the holders, and an app that stays visible through another set. When a changed set carries row-level rules, `rowLevelRules.permissionSets` names it. Only callers who may manage metadata can use it, and it saves nothing.
- **Explain says where an adjustment came from.** `POST /security/explain` answers keep `allowed` exactly as before and gain optional fields. An object-permission contributor and a field verdict carry `adjustment: { kind, permissionSet?, position?, cell?, appValue? }` when an organization adjustment changed the cell (`cell_adjusted`), added it (`row_added`), or added the set to a position (`set_added_to_position`). A set the organization removed from a position is listed with `state: 'removed'` and `adjustment.kind: 'set_removed_from_position'`. The default-visibility layer gains `adjusted: true` and `appDefault` when the organization changed an object's sharing model.
- **Schemas** `AccessImpactRequestSchema`, `AccessImpactAnswerSchema` and `ExplainAdjustmentSchema` are exported from `@objectstack/spec/security`. `computeAccessImpact` and the provenance readers are exported from `@objectstack/core`.
