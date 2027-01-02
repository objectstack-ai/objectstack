---
'@object-ui/components': patch
'@object-ui/core': patch
'@object-ui/plugin-form': patch
---

fix(ui): a required field that a new record opens with a computed default can no longer be saved empty

Clause-②: no
Metadata-protocol: none

- On a form that creates a record, a field that is `required` (or whose `requiredWhen` holds) and has an expression as its `defaultValue`, such as `today()`, is marked as required when the form works the default out. A person who clears it gets the "is required" message, as with a fixed default. Before, the field had no mark, and a cleared one was filled again by the server without a word.
- It holds for every form that shows such a default: New in a dialog, drawer, tabs, wizard or page, a create opened by an action, quick create, a flow screen and a form block on a page.
- A default the form cannot work out, such as `NOW()`, stays the server's to fill, with "Set automatically when saved." under the field. A default that comes out empty is judged as before. Forms opened at `/forms/:name` and `/f/:slug` show no computed default and are unchanged.
- The server and the import are unchanged: a missing value is still filled from the default.
- An app that wants a default as a suggestion only leaves `required` off the field.
