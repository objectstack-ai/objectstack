---
'@objectstack/spec': patch
'@objectstack/metadata-protocol': patch
'@objectstack/objectql': patch
---

fix(seed): a parent named in a tree field of a seed is stored as its record's id

Clause-②: yes (widening)
Metadata-protocol: none

A seed that named a parent in a `tree` field, such as `{ name: 'Boards', parent_group: 'Materials' }`, stored the text `Materials` where the parent's id belongs, and the load reported success. The list then showed "Restricted record" as the parent, and nothing that follows the tree found it. The name is now resolved to the record's id, as in a `lookup`, whatever the order of the rows.

What you will see differently:

- A parent that does not exist is reported by the load, by name, and the row is stored with its parent empty. Before, such a load reported success. Add the missing parent to the seed, or correct its name.
- A row that already holds the text is put right by the next load of an `upsert` dataset. An `ignore` dataset does not write over a row it finds, so correct such a row by hand.
- When the tree field is part of the dataset's `externalId`, such as `['name', 'parent_group']`, the row is found by the text it holds and put right in place, in `upsert` and `ignore` datasets alike. No second copy is added, and a row you deleted before the upgrade stays deleted where the load keeps a record of the rows it seeded.
- When a seed is loaded into each organization, a tree parent written as an `id` links to that organization's own row.
- The upgrade plan does not count a seeded row of a tree as edited because its parent is stored as an id. Like any reference, the parent is not compared, so a parent you changed yourself is not counted either.

The published enum `fieldType` of `ReferenceResolutionSchema` in `@objectstack/spec` also takes `tree`.
