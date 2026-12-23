---
'@object-ui/app-shell': patch
'@object-ui/plugin-detail': patch
'@object-ui/plugin-grid': patch
'@object-ui/react': patch
'@object-ui/types': patch
'@object-ui/data-objectstack': patch
'@object-ui/i18n': patch
---

feat(ui): a related list on a record page offers Import beside New, with the parent record filled in

Clause-②: yes (widening)
Metadata-protocol: none

A related list now offers Import wherever the child object's own list page offers it: `userActions.import`, the object's effective API operations and the caller's create grant all have to allow it. `visibleWhen` and `disabledWhen` of `userActions.import` are read against the parent record. It is not offered where an imported row would not be linked to the parent, or where the page author wrote `actions: []` on the list.

The wizard fills the relationship field with the open record on every row. The mapping step does not ask for that column, and the downloaded template leaves it out. A file that carries it anyway is checked: an empty cell or one naming the same record imports, and a row naming another record is refused with a sentence that names the row. The related list refreshes when the import ends.

New public surface:

- `ImportWizard` takes `fixedValues` (`ImportFixedValue[]`, exported from `@object-ui/plugin-grid`): values the opener already knows, sent on every row.
- `RelatedRecordHandlers` in `@object-ui/react` takes `onImport` and `importDisabled`. A host that sets neither shows no Import, as before.
- `downloadImportTemplate(resource, { fields })` names the template's columns. Called without `fields` it sends what it sent before.
