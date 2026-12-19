---
'@objectstack/spec': patch
---

fix(spec): the protocol-19 `field-related-list-placement-removed` conversion reads the parent's extensions in the stack

Clause-②: no
Metadata-protocol: none

Follow-ups on the conversion that rewrites a relationship field's retired `relatedList: 'primary'` (`os migrate meta`, stored rows, built artifacts):

- Where an extension of the parent in the same stack already places the list in a group (a group it adds by `place`, `{ group: { key, label, relatedList } }`, or the `fieldGroups` a `.custom` extension writes), the conversion now only deletes `'primary'` and adds no group of its own to the parent. Before, it added a second group naming the same list, and the table was drawn twice.
- A group an extension adds by `place` applies only on a parent that declares `fieldGroups`. Where the parent declares none and the conversion adds it none for another list, the conversion still adds no group for this list, and its notice now says the list is a tab of the parent, names the extension's group, and says that group puts the table back in the record body once the parent declares a field group. Before, the conversion added a group, which made the parent declare groups, so the extension's group applied too and the table was drawn twice.
- Where the added group is the parent's first, its notice now also says that what the parent's extensions place in groups applies from then on. The added group's key is never the key of a group an extension of the parent places; before, it could take that key, and the extension's group was then not applied.
- The added group's notice says the table draws above the fields no group holds whenever the parent has such a field, counting the fields an extension of the parent in the stack adds (a field is held when its `group`, or the extension's `place`, puts it in a group of the parent or one the extension places). Before, only the parent's own fields were counted, so that sentence could be missing.

One converted case changes meaning, and its notice says so: where the parent declares no field groups and only an extension's unapplied group names the list, the body table `'primary'` drew becomes a tab of the parent until the parent declares a field group. Nothing to migrate.
