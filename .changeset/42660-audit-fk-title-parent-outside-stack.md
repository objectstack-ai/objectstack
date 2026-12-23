---
'@objectstack/spec': patch
---

fix(spec): the v19 title conversion no longer tells an audit relationship whose parent is outside the stack to write a related-list entry

Clause-②: no
Metadata-protocol: none

The `field-title-keys-to-parent` conversion moves a relationship field's `relatedListTitle` to its parent's `relatedLists`. Where the field is an audit relationship (`created_by`, `updated_by` or `owner_id`) and its parent is not an object of the stack, the TODO it leaves in sources and the notice it gives when it deletes the title at rest both told the author to write `{ list: child, label }` on the parent. No related list is drawn for an audit relationship, so that entry would title a sibling list or none. Both now say the title has no effect and can be deleted, as the conversion already says where the parent is in the stack. An ordinary relationship keeps its advice, and what the conversion writes is unchanged.
