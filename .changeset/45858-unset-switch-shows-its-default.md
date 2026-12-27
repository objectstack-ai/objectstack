---
'@objectstack/spec': minor
'@object-ui/app-shell': patch
'@object-ui/i18n': patch
---

fix(spec,app-shell): a Studio switch that is on while it is unset is drawn on, and an emptied Action layout goes back to unset

Clause-②: yes (widening)
Metadata-protocol: semantic

Studio drew some switches off although the page behaves as on while the key is not set, so an author who wanted the feature turned it on and an author who wanted it off saw nothing to turn off. The published JSON Schema now says `default: true` for these keys, and Studio draws the unset switch on:

- a board's `showFieldLabels` and `hideEmptyFields`;
- a Gantt chart's `autoZoomToFilter`, `dependencyTypes`, `interactions.move`, `interactions.resize`, `interactions.progress`, `interactions.link` and `timeSegments.showMidnight`;
- a list view's `resizable`, `compactToolbar`, `showRecordCount` and `exportOptions.includeHeaders`;
- an interface page's `showRecordCount`, a report's `exportOptions.includeHeaders` and a field's `showOnCreate`.

It is a note for tools, not a value: a parse adds nothing, an unset key stays unset in what is saved and published, and every page behaves as before. One press writes `false`; a second press writes `true`, which means the same as unset.

In an object's Action layout, taking the last name out of a row stored an empty list, which moves every action to the More menu for all users. The row now goes back to unset. Where an empty list is stored already, the form says that every action is in the More menu and offers a button back to the usual order. Names under More menu with no button were refused at the save; they are now saved with an empty button list, and the form says the same there.
