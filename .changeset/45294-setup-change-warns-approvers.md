---
"@objectstack/spec": minor
"@objectstack/metadata-protocol": minor
"@objectstack/runtime": minor
"@objectstack/lint": minor
"@object-ui/app-shell": patch
---

feat(setup): changing a permission set or a position in Setup warns when it breaks an approval flow

Taking a right away from an installed app's permission set, or a permission set away from its position, could leave an approver unable to make the write of the step after the approval. The change saved in silence, and the flow failed at the next approval. Setup now says so when the change is saved: it names the flow, the step and the person (`flow-decider-write-ungranted`), as saving the flow itself does.

- The flows of every package are judged, and only what this change breaks is reported: a step that already failed for the same people is not reported again. When two administrators save at the same moment, the warning may also name what the other one changed.
- It also warns when an adjusted position or permission set is set back to the app's own, and when an upgrade notice is resolved by such a change.
- It is a warning. The change is saved first and is never refused, undone or failed by the judgement. If the flows cannot be judged, the answer reports nothing and the server log carries one warning.

`PUT /api/v1/security/permission-sets/:name/adjustment` and `PUT /api/v1/security/positions/:name/adjustment` answer the findings as `advisories`, the key and the shape a metadata save answers. The key is absent when there is nothing to report. A dry run judges no flow. `@objectstack/lint` exports `addedDeciderWriteFindings(before, after)`, the comparison behind it.

Clause-②: yes (widening)
Metadata-protocol: added
Skills-docs: none — the lint rule table in skills/ states what the rule judges, which has not changed; the two doors are Setup's own and are taught nowhere in skills/
