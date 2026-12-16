---
'@objectstack/spec': minor
'@objectstack/lint': patch
'@object-ui/app-shell': patch
'@object-ui/i18n': patch
---

feat(spec)!: a field group may place a lookup child; the FK's `relatedList: 'primary'` and `true` retire, so `relatedList` only says `false`

Clause-②: yes (narrowing)
Metadata-protocol: narrowed
Skills-docs: follow-up #41416 — skills/objectstack-data/rules/validation.md (its line on a `relatedList: 'primary'` lookup's `inlineColumns`)

<!-- adr-0087: registered field-related-list-placement-removed, field-related-list-placement-retired -->

**BREAKING** FROM `field.relatedList: false | true | 'primary'` TO `field.relatedList: false`. Where a child's table sits is the parent's layout (ruling 7732150933 on #41407), so the FK's two layout values leave and a parent field group now places any inbound `lookup` or `master_detail` list. No switch restores the old values.

- **Placement.** `isGroupPlaceableRelationship` is true for every `lookup` / `master_detail` FK not declaring `relatedList: false`, and `isBodyTableRelationship` only where a field group of the parent names the list (`fieldGroups[].relatedList`). A group naming a plain lookup child draws its table at the group on the record page and inlines it in the parent's create and edit forms, as a `master_detail` child already was. A group-placed table keeps its tab, also on a parent that declares no `relatedLists`.
- **Refused.** `relatedList: 'primary'` and `relatedList: true` fail `tsc` and the parse with a prescription: delete the key, and for a table in the record's body add `{ key, label, relatedList: '<child object>.<field>' }` to the parent's `fieldGroups`. `relatedList: false` keeps its meaning: this relationship derives no related list (not a permission switch); a group naming such a list is refused as before, with the refusal text now naming `relatedList: false`.
- **Conversion** (protocol 19, `field-related-list-placement-removed`, `os migrate meta --from 18`): `true` is deleted; `'primary'` is deleted, and where the parent is in the same stack and no group of it names the child, a group `{ key, label, relatedList: 'child.field' }` is appended to the parent's `fieldGroups`. Where the parent is not in the stack the key stays and a TODO is reported; at rest (a stored row) the key is deleted.
- **Studio.** The field inspector's related-list control offers two modes, shown and hidden (`relatedList: false`); a stored retired value reads as shown and is cleared on the next pick. The group inspector offers every lookup and master-detail list the FK does not hide.
- **Lint.** The line grid's parent-header checks judge a lookup child only where a field group of the target object places it.
