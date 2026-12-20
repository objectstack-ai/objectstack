---
'@objectstack/spec': patch
'@objectstack/platform-objects': patch
'@object-ui/i18n': patch
'@object-ui/app-shell': patch
---

fix(studio): repeater rows mark the right required inputs, explain themselves, and show plain text

Clause-②: no
Metadata-protocol: none

Studio's metadata forms are easier to read in five places:

- A navigation item's ID shows its required marker on the item kinds that need one and not on a separator, which needs none. A union row's declared input with no `required` of its own now takes the row kind's own requirement; the app form's navigation `id` input no longer declares one for every kind.
- A navigation item's Params input is a plain JSON box. It no longer shows a notice naming an internal renderer that "is not registered yet".
- Forty-nine inputs inside repeaters (an action's parameters, a dashboard's widgets, filters and header buttons, a flow's nodes, connections and variables, a select field's options, a dataset's dimensions and measures, a page's regions, a report's blocks, a view's columns and quick filters) now carry a line of help, in every shipped language.
- No Studio message shows markdown backticks. Permission hints name the "Manage Metadata" permission by its screen name; the removed-validation-type notice shows the replacement settings as code.
- The hint for an agent's skill that more than one package offers now also reads true for an agent that belongs to no app.

No metadata shape changed. Nothing to migrate.
