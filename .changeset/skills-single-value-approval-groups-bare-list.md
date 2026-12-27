---
'@objectstack/skills': patch
'@objectstack/spec': patch
---

docs(skills): the UI skill recommends `metric` or `kpi` for a single value and teaches `variant: 'bare'` on a related list in a card; the i18n skill names an approval step's `groups` key

Clause-②: no
Metadata-protocol: none

In `objectstack-ui`:

- `rules/dashboards.md`, the Single value row, recommends `metric` or `kpi`. `gauge`, `solid-gauge` and `bullet` are still accepted, so a stored dashboard that uses one loads, but each draws the same plain number with no dial; the row said they would gain one.
- `rules/pages.md`, the `record:related_list` row, teaches `variant: 'bare'` for a list inside a `page:card`: it drops the list's own outline, fill and inset. The record page's related column and the enlarged tab do not read the key.

In `objectstack-i18n`, the key map of `SKILL.md` names `flows.{flow}.approvals.{node_id}.groups.{group}`, the name an approval request shows for an approver group. The key is the `group` written on an entry of the step's `approvers` or `fallbackApprovers`; the groups an `expression` approver forms by `resolveAs` (one per department, position or team it returns) have no key. A new eval case translates the groups of a step that needs approval from every group.

The translation ledger's note on `flows.approvals.groups` (`liveness/translation.json` of `@objectstack/spec`) now says the same two limits, as `os validate` judges them.

Each skill file keeps its size: the new text is paid by cuts of restatement in the same file. Nothing an author can write changes.
