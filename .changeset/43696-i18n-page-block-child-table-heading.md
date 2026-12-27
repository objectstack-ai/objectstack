---
'@objectstack/lint': patch
---

fix(lint)!: `os i18n extract` and `os i18n check` ask for the child-table heading a master-detail form on a page draws

Clause-②: yes (narrowing)
Metadata-protocol: none

<!-- adr-0087: not-required (no-migration-prescription) no authorable key, accepted value or stored row changes; what narrows is the coverage report, which now expects the heading keys an `object-master-detail-form` page block draws, and a translator fills them by adding bundle entries, which no metadata migration writes -->

An `object-master-detail-form` block on a page heads each child collection it lists with the label of the parent's field group that places the child (`fieldGroups[].relatedList`), whatever create and edit the object offers. The translation tools asked for that heading only where the object itself offers a form, a flow screen opens one, or the group titles a field tab. They now also ask for `objects.<parent>._sections.<group>.label` where a page block draws the label. A project whose object offers a form anyway is asked once, as before.

Only the groups the block draws are asked for: the first group that places the child of a `details` entry. An entry with a `title` of its own is headed by that title; the group is then asked for only where its label still names the collection's tab, or its stop in the form's section navigation.

**BREAKING** for a project with such a heading untranslated that runs `os i18n check --strict`, `os i18n check --threshold`, `os lint --i18n-strict` or `os i18n extract --check`: a run that passed before can now fail and name the missing key. The remedy is to run `os i18n extract`, then translate the new `_sections` entries. `os i18n check` without those flags still exits 0 and lists the gap as a warning; `os validate` is unchanged.

Limit: a page authored as source (`kind: 'html'` or `'react'`) is not read for these blocks.
