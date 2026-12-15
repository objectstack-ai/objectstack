---
'@object-ui/app-shell': minor
---

fix(app-shell): with no `relatedLists`, a record page's related-list tabs follow the order the lists are declared in, not "master-detail children first"

Clause-②: yes
Metadata-protocol: semantic

Who sees it: anyone opening the record page of an object that declares no `relatedLists` and has both `master_detail` and `lookup` children.

- **Before:** the tabs were ordered by the type of the relationship: every `master_detail` child first, then every `lookup` child.
- **Now:** the tabs follow one declaration order: the child objects in the order the stack serves them, and each child's relationship fields in its field order, whatever their type. A `lookup` child declared before a `master_detail` child now has its tab first.
- **Unchanged:** a declared `relatedLists` keeps its own order. Which lists show, their titles, columns and body-table placement are unchanged. Lists that a declared `relatedLists` does not name but still keeps (body tables, another package's lists) follow the named ones in the same declaration order.
- **To keep a particular order**, declare it on the parent: `relatedLists: ['task', 'note']`. A reader who rearranged the related tabs keeps their arrangement; the page offers to restore the new default order.
