---
"@objectstack/spec": patch
"@objectstack/platform-objects": patch
"@object-ui/app-shell": patch
---

Clause-②: no
Metadata-protocol: none

Studio no longer shows a schema's English developer description as help under any repeater row. A row whose inputs the form lists (an app's areas, a dashboard's widgets, a flow's nodes and the rest) showed that description under every input that had no help of its own, and under every input of an object it nests, in every locale. Every repeater row, card or grid, now follows the rule rows built from the schema already followed: an input shows the form's own help, translated by the locale bundles, or no help. Help a form declares is unchanged.

An area's navigation items in the app editor are now named and explained in the console's language, like the app's own navigation items: the app form declares one list of row inputs and both lists use it, and the platform translation bundles carry them in all ten translated locales. The view form now declares a column's prefix inputs (field and display, with a badge or text choice), named and translated for any console that draws column rows; Studio's column inspector does not yet. What an app or a view can declare, and how it is parsed, is unchanged.
