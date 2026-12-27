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
Skills-docs: follow-up owed — content/docs/permissions/sharing-rules.mdx, skills/objectstack-data/rules/security.md

```ts
sharedWith: { type: 'position', value: 'finance_manager', withinRecordCompany: true }
```

Off by default. Without it nothing changes: every holder of the position gets every matched record, whatever company they work in.

With it, and from the second company of an organization on, a matched record goes only to the holders whose post covers the company the record is marked with: a post in that company, or above it, the top of the group included. A record that is marked with no company, or with the unit at the top of the group, goes to the holders at the top. In an organization with fewer than two companies the rule shares as it does without the option. It chooses whom this one rule shares with. It takes away no access that comes from anywhere else.

- **`@objectstack/spec`.** `sharedWith.withinRecordCompany?: boolean`. Beside a recipient type other than `position` it is refused at parse, with the reason.
- **`@objectstack/plugin-sharing`.** Access follows when a record changes company, when a post starts, ends or changes unit, when a unit moves, is switched off or becomes a company. An organization's own rule stores the option in `sys_sharing_rule.within_record_company`; both save doors refuse it beside another recipient type.
- **`@objectstack/rest`, `@objectstack/client`.** `POST /api/v1/sharing/rules` and `shares.rules.save()` accept `withinRecordCompany`.
- **`@objectstack/lint`.** `sharing-rule-object-without-company` (warning): the option is on and the rule's object keeps no company on its records, so from the second company on only the top of the group would get them.
- **`@objectstack/cli`.** The organization ownership report names a declared rule that is refused for this reason.
