---
'@objectstack/spec': patch
'@objectstack/metadata-core': patch
'@objectstack/objectql': patch
---

fix(spec): after the upgrade from 19.0.0, an app of several packages keeps the table titles, inline editing and body tables it chose

Clause-②: no
Metadata-protocol: none

19.1 retired six layout values on a relationship field: `relatedListTitle`, `inlineEdit`, `inlineTitle`, `inlineColumns`, `inlineAmountField` and `relatedList: 'primary'`. The platform converts them when an installed app loads: each moves to the parent object. Where another package of the same app defines the parent, they were deleted instead, so the parent's page showed the default title, a table that is read only and has no total, or a tab in place of a table in the page. `relatedListColumns` was fixed the same way before.

The conversion now sees the whole app and keeps the values:

- `relatedListTitle` becomes the `label` of a list placement of the package that brings the child object.
- `inlineEdit`, `inlineColumns` and `inlineAmountField` go on the field group that places the child, in the package that holds that group.
- `inlineTitle` becomes the label of that group where a package places it on another package's object.
- `relatedList: 'primary'` becomes a field group. The package that defines the child places it on the parent. If the parent declares no field groups, its own package gets the group.
- The translated titles in the language packs of the app follow.

What the parent's own package declares is not changed: a label, a column list or a total that it states stands. Two values are still lost:

- `inlineTitle`, if the parent's own field group places the child: that group always has a label, which stands. The start log names the title. To show it, write it as the label of that group.
- `relatedListTitle` of a table that has no tab, because the parent's `relatedLists` has neither `'*'` nor an entry for it, also inside one package. To keep it, add `{ list, label }` to the parent's `relatedLists`, which also gives the table a tab.

Each package is still converted only inside the range it declares. Where a parent package built after the retirement should have taken a value, the start log names the value and says what to write.

No action is needed. The stored copy of an app was never rewritten, so the values come back at the next start, also when the app already ran on 19.1.0.
