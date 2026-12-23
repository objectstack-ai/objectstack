---
'@objectstack/spec': patch
---

fix(spec): the 19.1 move of a child's form-grid keys lands on the group the served parent draws

Clause-②: no
Metadata-protocol: none

The `field-inline-grid-keys-to-placing-group` conversion moves a relationship field's `inlineEdit`, `inlineColumns` and `inlineAmountField` onto the parent's field group that places the child. Where the parent has object extensions in the same stack, it could pick a group the record page never shows, so the moved value acted on nothing. It now picks the group the served parent draws, the first one naming the list in the parent's served `fieldGroups`:

- **An extension's `fieldGroups`.** In a stack that names its package (`manifest.id`, or the root `id` of a package body, as a built artifact and `os migrate meta` hand each body over), the extension is that package's, and a package is never its own object's `.custom` pair. Its `fieldGroups` are not served, so the value no longer moves there. Only a stack that names no package, stored rows read beside one another, reads a stored extension's `fieldGroups` as the pair's, served whole: the value moves onto its first group naming the list, or is deleted with a notice where none does. It no longer falls back to the parent's own groups, which the pair's list replaces.
- **Only the extension the runtime keeps.** A package keeps one extension of an object, the last entry. In a stack that names its package, a group placed by an earlier entry is no longer chosen.
- **Splice order.** A placed group (`place[].group`) spliced before the parent's own group naming the same list is the one drawn, so the value moves onto it. A placed group the fold does not add is no longer chosen: the parent declares no `fieldGroups`, the key is already a group of the parent's or of an earlier placed group, or, in a stack that names its package, the group places a child that is not an object of that stack. Such a group is judged by the child it places itself, so it also brings no anchor for another placed group and claims no key.

Authors write nothing new. A project upgraded with `os migrate meta --from 19.0` may see a value land on a different group, or be deleted with a notice where no drawn group places the child.
