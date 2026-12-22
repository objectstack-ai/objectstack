---
'@objectstack/skills': patch
---

docs(skills): the data skill's relationships rule names `relatedListColumns` among the keys a child's field refuses, and its related-list example references the parent it names

Clause-②: no
Metadata-protocol: none

`objectstack-data` `rules/relationships.md`, wording only. Nothing an author can write changes.

- **§ The placed table's keys.** The list of keys a child's relationship field refuses since 19.1 now ends with `relatedListColumns` and names where its columns live: the parent's `relatedLists[].columns`. An author holding the old key had no pointer to its replacement in the skill.
- **§ Detail-page related lists.** The example's child FK referenced `'invoice'` under a comment naming the parent `project`; it references `'project'`. The gloss on derived columns says a child with no `highlightFields` gets a field walk.

The additions are paid in the same file: the related-list example lists two columns instead of four, the catalog auto-fill bullet drops the field names the example above it already shows, and three sentences are tightened. The file stays within its token ceiling, which is unchanged.
