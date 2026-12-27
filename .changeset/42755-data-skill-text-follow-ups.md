---
'@objectstack/skills': patch
'@objectstack/spec': patch
---

docs(skills): the data and UI skills match four behaviours the platform already has

Clause-②: no
Metadata-protocol: none

Skill text, one eval case, one docs sentence and one upgrade-note sentence are corrected. Nothing an author can write changes.

**objectstack-data**

- Row-level security (`rules/security.md`): a `modifyAllRecords` holder may hand a row they own to someone else, whoever created it. A row they own gets no stand-in check, and the transfer needs no `allowTransfer`. A row that only a share or the queue gives them still needs `allowTransfer`. Their other updates still get the stand-in.
- Assigning a permission set (`rules/security.md`): a `sys_user_permission_set` row needs a `valid_until` that is still ahead and a `reason`. A grant without them is refused `400 VALIDATION_FAILED`. A seed and the set a new account starts with are exempt. `valid_from` stays optional.
- Change Owner (`rules/relationships.md`): a `transferBehavior: 'cascade'` that the dialog can never offer is refused by `os validate`, `os build` and `os lint`, and at a Studio or MCP save, which judges the saved package and the packages it depends on. The rule points at `os explain` for the rule ids.
- Eval case 36 (`evals/objects-fields-relationships.json`): an answer may add the field to `sys_user` in code with `defineObjectExtension`. An answer that writes `badge_number__c` in its code fails.

**objectstack-ui**

- Dashboards (`rules/dashboards.md`): the save of an object extension that newly leaves a stored dataset's `record`-mode total ungrouped is refused, as an object save is.

**Docs and upgrade notes**

- `content/docs/deployment/validating-metadata.mdx` and the reason of the `dataset-record-mode-measure-ungrouped-refused` upgrade note: the refusal also covers a field that a package's own object declares and that package's extension declares again.
- ADR-0058 D4 and ADR-0066 record the first point as a dated note.
