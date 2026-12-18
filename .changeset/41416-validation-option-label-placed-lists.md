---
'@objectstack/skills': patch
---

docs(skills): the option-label rule's scope in `objectstack-data` names the parent's field group, where it still named the retired `relatedList: 'primary'`

Clause-②: no
Metadata-protocol: none

`skills/objectstack-data/rules/validation.md` § Option Values lists where `os validate` and publish refuse a choice label written in place of the option value. Three of its lines still described the line-grid part of `display-rule-option-label` by the child field's `relatedList: 'primary'`, which no longer says where a list sits. They now say what the rule reads: the `inlineColumns` of a `master_detail` or lookup field are judged where a field group of the parent places the child (`fieldGroups[].relatedList`), an unplaced relationship's columns are accepted and never matched, and `parent.F` in a field's `uiReadonlyWhen` is left unjudged when two placed relationships name different parents or none is placed. The file is two bytes shorter. Nothing in the platform changes.
