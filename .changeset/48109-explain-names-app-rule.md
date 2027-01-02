---
'@objectstack/plugin-security': patch
---

fix(plugin-security): the access explanation names a sharing rule that an app ships

Clause-②: no
Metadata-protocol: none

- Where a sharing rule that an installed app ships opens a record, `POST` and `GET /api/v1/security/explain` with a `recordId` now carry the rule's label in `reason.rule.label` (and `companies.reason.rule.label`), and `withinRecordCompany` where the rule stays within the record's company. Before, only a rule an organization made itself had them, and an administrator was told "a sharing rule" without which one.
- The label is given to a person who may see the rule in the list of sharing rules, in their language where the app translates it. Anybody else gets the rule's machine name alone, as before.
- Every verdict is unchanged.
