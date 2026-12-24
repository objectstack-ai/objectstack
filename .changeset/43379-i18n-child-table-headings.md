---
'@objectstack/lint': patch
---

fix(lint)!: `os i18n extract` and `os i18n check` ask for the heading a field group gives a child table, and for a tab title an arrangement writes on another package's object

Clause-②: yes (narrowing)
Metadata-protocol: none

<!-- adr-0087: not-required (no-migration-prescription) no authorable key, accepted value or stored row changes; what narrows is the coverage report, which now expects two families of keys it missed, and a translator fills them by adding bundle entries, which no metadata migration writes -->

Two texts a page translates that the translation tools never asked for:

- The heading of a child table. A field group that places a child table (`fieldGroups[].relatedList`) heads the child's grid on the parent's create and edit form with its label. The tools now ask for `objects.<parent>._sections.<group>.label`, on the project's own objects and for a group an extension of the project places on another package's object.
- A tab title a `.custom` arrangement writes. Where the object extension of a `.custom` package gives a related list a `label` (`relatedLists: [{ list, label }]`) on an object the project does not define, the tools now ask for `objects.<object>._relatedLists.<list>.label`. A list it only names, reorders or hides is not asked for.

A heading no page draws is not asked for: the group has no label, the child has no `lookup` or `master_detail` to the object (or that field says `relatedList: false`), an earlier group already places the same table, or the object offers neither a create nor an edit form (its API may be closed, `enable.apiEnabled: false`) and the group titles no field tab, unless a page's `object-master-detail-form` block draws the heading.

**BREAKING** for a project with one of these texts untranslated that runs `os i18n check --strict`, `os i18n check --threshold`, `os lint --i18n-strict` or `os i18n extract --check`: a run that passed before can now fail and name the missing key. The remedy is to run `os i18n extract`, then translate the new `_sections` and `_relatedLists` entries. `os i18n check` without those flags still exits 0 and lists the gap as a warning; `os validate` is unchanged.

Limits, all on an object the project does not define: the tools cannot see it, so they may ask for the heading of a placed group it does not draw (it declares no `fieldGroups`, it already declares that group's key, or it offers no form). Translate the heading, or remove the group from the extension. The heading of a group that only a `.custom` arrangement introduces there is not asked for, because it cannot be told from a group of the object the arrangement restates. A tab title the arrangement writes again with the owner's own label is asked for too, although the page already shows the owner's translation: translate it, or leave the `label` out.
