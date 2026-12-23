---
'@objectstack/lint': minor
'@objectstack/spec': minor
---

fix(lint)!: an object extension's placing group naming a list it cannot place is refused with related-list-group-not-body

Clause-②: yes (narrowing)
Metadata-protocol: narrowed
Skills-docs: none — skills/ teach a placing group only in its valid shape, and the generated object reference already says a group naming a list its FK suppresses is refused where the child's fields are known; this change makes that sentence true for an extension's groups too

<!-- adr-0087: registered object-extension-placing-group-not-body-refused -->

**BREAKING** accept-set narrowing at the `object_extension` metadata write door and on the CLI.

- **An extension's placing group is judged for what it places.** `objectExtensions[].fieldGroups[i]` and `objectExtensions[].place[k].group` whose `relatedList` names a relationship of the extended object that no group can place (a `lookup` / `master_detail` FK declaring `relatedList: false`, or record pointers only) are now `related-list-group-not-body` at `error`, with the extended object as the parent, as the object's own group already was. `os validate`, `os build` and `os lint` report it, and a save of the `object_extension` through the metadata write door (Studio's layout editor on a `.custom` extension, REST, MCP) is refused `422 INVALID_METADATA` at `objectExtensions[0].fieldGroups[i].relatedList` (or `.place[k].group.relatedList`). Before, such a group saved and drew nothing.
- **The sentence is the object's.** It reads `Object extension of 'x' fieldGroups[i].relatedList '…'` (or `place[k].group.relatedList`) where the object's reads `Object 'x' fieldGroups[i].relatedList '…'`, and the rest is word for word the same. The object's own sentence does not change. `@objectstack/spec/data` exports `extensionGroupNotBodyRefusal` (and its answer type `ExtensionGroupNotBodyRefusal`), which writes it.
- **Stored metadata:** a stored `object_extension` row carrying such a group still loads and registers unchanged. Its next save is refused, even for an unrelated edit of that extension, until the group is fixed. A save of another item (the extended object, the child, another package's extension) is not charged with it.

| Before (refused now) | After |
|:--|:--|
| `fieldGroups: [{ key: 'tasks', relatedList: 'leave_task' }]` on an extension of `leave_request`, where `leave_task.request_id` declares `relatedList: false` | remove `relatedList: false` from that FK, or name only a placeable list as `object.field`, or remove the group's `relatedList` |
| `place: [{ group: { key: 'memos', relatedList: 'leave_memo' } }]` where `leave_memo` points at records only through a text field declaring `referenceVia` | remove the group's `relatedList`, and name the list in the object's `relatedLists` to show it as a tab |

FROM → TO: an extension placing group naming a suppressed FK list or a record pointer list → a group naming a list its FK derives, or no `relatedList`. Fix: remove `relatedList: false` from the child's FK, name a placeable `object.field`, or remove the group's `relatedList`.

`os migrate meta` lists the entry `object-extension-placing-group-not-body-refused`.
