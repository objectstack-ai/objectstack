---
'@objectstack/spec': minor
'@object-ui/layout': patch
'@object-ui/app-shell': patch
'@object-ui/types': patch
---

feat(spec, layout, app-shell): a navigation entry with no `label` that opens a report or a page shows that report's or page's current label

Clause-②: no
Metadata-protocol: semantic

An app navigation entry without a `label` already showed, at render time, the current label of the view, object or dashboard it opens. A `report` entry naming a `reportName` and a `page` entry now do the same: the menu shows the report's or the page's label, in the viewer's language, and a renamed report or page shows its new name on the next load. Before, such an entry showed the target's machine name (for example `ge_jinji_chengdu_yu_gu_feiyong`), which is what the design mode's "Add menu item" wrote for a report or a page, and what a page created in the console writes when it is given no name. Entries already stored this way change with no edit. An entry whose target carries no label, or has not loaded, still shows the machine name. A `label` you write still renders verbatim. Nothing is stored for the absent case.

`BaseNavItemSchema.label`'s describe now names report and page beside view, object and dashboard. The accepted shape does not change.

`@object-ui/layout`: `NavLabelTarget` gains `{ kind: 'report'; reportName }` and `{ kind: 'page'; pageName }`, and `resolveNavItemLabel` asks a host's `NavTargetLabelResolver` for both. A host resolver that switches over `NavLabelTarget` and answers `undefined` by default keeps working, and those entries keep showing the machine name until it answers the two kinds.

`@object-ui/app-shell`: `useNavTargetLabel` answers the two kinds from the served label (a page from the app bundle first), read by name where the caller asks for it, and the recent-items list asks the same resolver, so a menu entry and a recent row that open one report or page show the same text.
