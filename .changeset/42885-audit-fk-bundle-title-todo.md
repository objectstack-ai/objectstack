---
'@objectstack/spec': patch
---

fix(spec): the upgrade TODO on a translated audit-relationship title says to delete it

Clause-②: no
Metadata-protocol: none

When `os migrate meta --from 18` runs over project sources and a translation bundle carries a `relatedListTitle` for an audit relationship (`created_by`, `updated_by` or `owner_id`) whose parent object is defined outside the stack, the TODO on that bundle string used to tell the author to move it to `objects.PARENT._relatedLists.LIST.label`. No related list is drawn for an audit relationship, so that entry never exists, and the TODO on the field itself already says to delete the title. The bundle TODO now says the same: delete the string, because the title had no list to head.

What the conversion writes is unchanged; only the TODO text differs. An ordinary relationship's translated title and any translated `inlineTitle` keep their move advice.
