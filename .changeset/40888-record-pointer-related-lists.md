---
"@objectstack/spec": minor
"@objectstack/lint": minor
"@object-ui/app-shell": minor
"@objectstack/platform-objects": minor
---

Clause-②: yes (widening)
Metadata-protocol: added

A record page can now show the tasks and notes attached to its record. An object's `relatedLists` may name a child that points at records through a record pointer, a `text` field declaring `referenceVia` (the `object_name` + `record_id` pair `sys_task` and `sys_note` carry): `relatedLists: ['sys_task', 'sys_note']` draws a Tasks tab and a Notes tab listing the rows whose pointer names this record, read through the ordinary data path, with the child's own columns and the order of the child's default list view; done tasks are included. Such a tab appears only where an entry names it; an object with no `relatedLists`, or one that leaves it out, shows none, and there is no per-object switch. Name the child bare, or `child.field` when it holds more than one pointer; a bare name of a child that also has a `lookup` / `master_detail` field to the object keeps naming those lists alone, as before, so name its pointer as `child.field`. An object entry's `label` and `columns` work as for any list.

`defineStack` (`os validate`, `os build`) and the metadata write door (`@objectstack/lint` `validate-related-list-refs`) now count a record pointer as an inbound relationship of every object, so such an entry is accepted; their refusal for a name that matches nothing says so and lists the pointer children among the relationships that exist. A field group's `relatedList` that names only a pointer list is refused with its own sentence (it used to get the unknown-name one): a pointer list is never a body table, so remove the group's `relatedList` and name the list in `relatedLists`. A field group naming a child's `lookup` / `master_detail` is judged exactly as before, whether or not that child also holds a pointer. A pointer whose `referenceVia` names no other field of its child is not counted. The built-in tab names (`sys_attachment`, `sys_approval_request`, `sys_activity`) and the activity-stream parts (`sys_comment`, `sys_audit_log`) keep their meaning. `@objectstack/spec/data` exports what both readers use: `isRecordPointerRelationship`, `isPointerRelatedListChild` and `fieldGroupPointerListRefusal`.

On the record page, "New" from such a tab opens the task or note form with the pointer prefilled to this record and locked: the record is shown read-only, by name, with the read-only note under it, and the object-name half is not shown. Changing or clearing the link from that form is not offered.

Tasks now have a default list, **By Due Date** (`sys_task` view `by_due_date`): every task you can see, done ones included, the soonest due first. It is the first view, so the Tasks list opens on it instead of Assigned to Me, and a record page's Tasks tab lists its rows in that order. Assigned to Me, Created by Me and All Tasks are unchanged, and Workbench's Tasks entry still opens on Assigned to Me.

Behaviour change for every object: a related list inherits its order from the child's default list view, and when no view item is marked `isDefault` for the child, that default is now the first view in the child's own `listViews`, as the `relatedList` field documentation already said. A child that declares inline `listViews` and no default view item used to list its related rows in record-id order; its related tabs now follow its first view's sort (for example, a user's Sessions, API Keys and Members tabs, newest first, and a record's Notes tab, most recently updated first). A child whose first view declares no sort is unchanged, and objects whose views come from a view file (`defineView`) already had a default and are unchanged.
