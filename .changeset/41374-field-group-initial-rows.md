---
'@objectstack/spec': minor
'@objectstack/platform-objects': minor
'@object-ui/types': minor
'@object-ui/plugin-form': minor
'@object-ui/app-shell': minor
---

feat(spec,ui): a field group that places a related list declares how many blank lines it starts with on the create form

Clause-②: yes (widening: a new optional key on `ObjectFieldGroupSchema` and on the `object-master-detail-form` details entry)
Metadata-protocol: added

**The key.** A `fieldGroups` entry with `relatedList` takes `initialRows`, a whole number of at least 1. The parent's create form then opens that table with as many blank lines, so a sales order starts with a line ready to fill instead of "No items yet" and an Add click. It is refused at `fieldGroups[i].initialRows` on a group without `relatedList`, and absent means no starting lines, as before.

**How a starting line behaves.** It is the line Add makes: every column empty, the child object's static defaults over them, and untouched until someone edits a cell. An untouched line is not saved and its empty required cells are not flagged; the save's notice counts it with the other blank lines it skipped. The edit form shows the stored lines and adds none. A table drawn as a list with a per-row form (`inlineEdit: 'form'`) starts empty, and the count is capped at the collection's `maxRows`. After "create another", the next record opens on its starting lines again.

**The block entry.** The `object-master-detail-form` details entry gains the same `initialRows`, with the same meaning; the console fills it from the placing group, and a page author can write it on the block. `@object-ui/types`' `ObjectFormSchema.subforms` entries carry it too.

**Studio.** The object metadata form's field-group repeater offers it as an Initial Rows row, labelled and explained in every translated locale.

Nothing changes for metadata that does not write the key.
