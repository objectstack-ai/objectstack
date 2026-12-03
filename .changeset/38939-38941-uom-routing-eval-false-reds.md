---
'@objectstack/skills': patch
---

fix(skills): a unit-of-measure field request reaches the unit rules, and five eval cases stop failing a right answer

Clause-②: no
Metadata-protocol: none

`skills/objectstack-data/SKILL.md`: the Field Types row of the routing table now reads "a unit of measure or `uom` (`unitConfig`, never free text)". With the earlier wording, a request for a `uom` text field was answered as a plain text field without opening `rules/field-types.md`, where `unitConfig`, `unitMode` and the UN/ECE codes are taught. The file grows by 27 bytes.

Five eval cases change their `assertions` (and three their `expected_output`); no skill text of those bundles changes:

- `objectstack-data` `objects-fields-relationships` 13 no longer forbids `ownership: 'user'` written on the object: it is the default, and writing it out is the same answer. A hand-added `assignee` / `assigned_to` field now fails beside the owner lookup.
- `objectstack-automation` `integrations-declared` 1 accepts `declared connector` for `defineConnector` and an `` `api` flow `` for `type: 'api'`.
- `objectstack-ui` `analytics-inline-vs-dataset` 2 no longer forbids `dateGranularity`, which a right answer writes on the dataset over the stored rolling field; it requires the escalation instead (`stored` or `app code`).
- `objectstack-ui` `views-apps-actions-pages` 6 accepts `master-detail` or the named `relatedList` for `master_detail` and `field group` for `fieldGroups`, and fails an answer that writes the React wizard form.
- `objectstack-ui` `views-apps-actions-pages` 23 accepts both forms `rules/actions.md` teaches: the per-record action, or the aggregate body that resolves a `BulkActionResult`. It fails the aggregate answer that writes the reason under `error` or objects in `succeeded`, which the console reports as unreadable.
