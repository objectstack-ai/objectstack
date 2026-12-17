---
'@objectstack/spec': patch
---

fix(spec): the protocol-19 `field-related-list-placement-removed` conversion reads the parent's extensions in the stack

Clause-②: no
Metadata-protocol: none

Two follow-ups on the conversion that rewrites a relationship field's retired `relatedList: 'primary'` (`os migrate meta`, stored rows, built artifacts):

- Where an extension of the parent in the same stack already places the list in a group (a group it adds by `place`, `{ group: { key, label, relatedList } }`, or the `fieldGroups` a `.custom` extension writes), the conversion now only deletes `'primary'` and adds no group of its own to the parent. Before, it added a second group naming the same list.
- The added group's notice says the table draws above the fields no group holds whenever the parent has such a field, counting the fields an extension of the parent in the stack adds (a field is held when its `group`, or the extension's `place`, puts it in a group of the parent or one the extension places). Before, only the parent's own fields were counted, so that sentence could be missing.

Nothing an author writes changes meaning. Nothing to migrate.
