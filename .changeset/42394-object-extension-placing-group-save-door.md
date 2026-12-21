---
'@objectstack/lint': minor
'@objectstack/spec': minor
---

fix(lint)!: an object extension's placing groups are judged at the object_extension save door, and an artifact reports each extension group once

Clause-②: no (narrowing)
Metadata-protocol: narrowed
Skills-docs: none — skills/ and content/docs teach an extension's placing group only in its valid shape (a `relatedList` naming a child with a lookup to the extended object, columns naming its fields), which the refusal accepts; no doc says the save door skipped the check

<!-- adr-0087: registered object-extension-placing-group-judged-at-save -->

**BREAKING** accept-set narrowing at the `object_extension` metadata write door.

- **The save door judges an extension's placing groups.** An `object_extension` write (Studio's layout editor on a `.custom` extension, REST, MCP) now runs `related-list-ref-unknown` and `related-list-column-unknown` on its `fieldGroups[]` and each `place[].group`, with the extended object as the parent, as an object write does for its own groups. A group whose `relatedList` names no inbound relationship of the extended object, or whose `tableColumns`, `formColumns[].name` or `amountField` name no field of the child, is refused `422 INVALID_METADATA` at `objectExtensions[0].fieldGroups[i].relatedList` (or `.tableColumns[j]`, `.formColumns[j].name`, `.amountField`; the same under `place[k].group`). Before, this door ran no reference check, and such a group saved and drew nothing. Under a package scope the door judges a child of the writing package's closure; a child outside it is left unjudged.
- **The CLI judges the group's `relatedList` name too.** `os validate`, `os build` and `os lint` now report `related-list-ref-unknown` on an extension placing group's `relatedList`, as they do on an object's.
- **One finding per extension group on a built artifact.** An artifact's top level repeats its package bodies' collections, and `related-list-column-unknown`, `related-list-ref-unknown`, `extension-placement-not-applied` and `extension-placement-anchor-missing` read both, so each extension finding was reported twice. They now read the package bodies when the stack has `packages[]`, and the top level otherwise.
- **Stored metadata:** a stored `object_extension` row carrying such a group still loads and registers unchanged. Its next save is refused, even for an unrelated edit, until the group is fixed.

| Before (refused at save now) | After |
|:--|:--|
| `fieldGroups: [{ key: 'tasks', relatedList: 'leave_task' }]` where `leave_task` has no lookup to the extended object | `relatedList` naming a child with a lookup or master_detail field to it, or `child.field` |
| `tableColumns: ['nope']` on an extension placing group | `tableColumns` naming fields of that child, or the key removed so the columns derive |

FROM → TO: an extension placing group naming no inbound relationship, or columns no child field carries → a child that points at the extended object, and fields of that child. Fix: name the child (or `child.field`) and its fields, or remove the column key.
