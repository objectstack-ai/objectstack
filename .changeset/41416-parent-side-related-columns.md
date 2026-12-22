---
'@objectstack/skills': patch
---

docs(skills): the data skill declares a related list's columns on the parent's `relatedLists` entry

Clause-②: no
Metadata-protocol: none

`objectstack-data` `rules/relationships.md`, § Detail-page related lists, still showed `relatedListColumns` on the child's relationship field. That key was removed in `@objectstack/spec` 19.1.0 and is refused at `os validate`, `os build` and `os lint`, so an AI author following the example wrote metadata that did not parse.

The example now declares the columns where the spec reads them, on the parent's `relatedLists` entry: `{ list: 'task', label: 'Tasks', columns: ['title', 'status', 'priority', 'due_date'] }`. The sentence under it says an entry's `columns` (child field names) override the derived columns (the child's `highlightFields`). Nothing else in the skill changes, and nothing an author can write changes.
