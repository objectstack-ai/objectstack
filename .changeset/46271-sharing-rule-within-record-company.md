---
'@objectstack/spec': minor
'@objectstack/plugin-sharing': minor
'@objectstack/lint': minor
'@objectstack/rest': minor
'@objectstack/client': minor
'@objectstack/cli': patch
---

feat(sharing): a sharing rule that finds its people by position can share each record only within the company it belongs to

Clause-②: yes (widening)
Metadata-protocol: added
Skills-docs: follow-up #46240 (skills/objectstack-data/rules/security.md, skills/objectstack-data/references/examples-objects.md); content/docs/permissions/sharing-rules.mdx follows with the console

```ts
sharedWith: { type: 'position', value: 'finance_manager', withinRecordCompany: true }
```

Off by default. Without it nothing changes: every holder of the position gets every matched record, whatever company they work in.

With it, and from the second company of an organization on, a matched record goes only to the holders whose post covers the company the record is marked with: a post in that company or one of its departments, or above it, the top of the group included. A record that is marked with no company goes to the holders at the top of the group, and to nobody where no unit stands above the companies. One that is marked with the top of a group, a unit with nothing above it and a company below it, goes to the holders at that unit alone. In an organization with fewer than two companies the rule shares as it does without the option. It chooses whom this one rule shares with. It takes away no access that comes from anywhere else.

- **`@objectstack/spec`.** `sharedWith.withinRecordCompany?: boolean`. Beside a recipient type other than `position` it is refused at parse, with the reason.
- **`@objectstack/plugin-sharing`.** Access follows when a record changes company, when a post starts, ends or changes unit, when a unit moves, is switched off or becomes a company. An organization's own rule stores the option in `sys_sharing_rule.within_record_company`; both save doors refuse it beside another recipient type, and `POST /api/v1/sharing/rules` refuses a value that is not `true` or `false`.
- **`@objectstack/rest`, `@objectstack/client`.** `POST /api/v1/sharing/rules` and `shares.rules.save()` accept `withinRecordCompany`.
- **`@objectstack/lint`.** `sharing-rule-object-without-company` (warning): the option is on and the rule's object keeps no company on its records, so from the second company on only the top of the group would get them.
- **`@objectstack/cli`.** The organization ownership report names a declared rule that is refused for this reason.

**A record's company can now decide who gets the record.** This replaces, in this release's notes on `owning_company_id`, the words that a move to another company changes nobody's access, that it changes access for nobody but those who hold the record scope `company`, that no permission reads the column, and that nobody's access depends on it. A rule with the option follows the move: its people in the old company lose the record, and those in the new one get it. So does any condition you write on the column yourself, in a sharing rule or a row policy: it is judged by the new company.

**The console follows in a second change of the same version release.** Until then its clone dialog drops the option without a word, so a clone made there shares with more people than its original.
