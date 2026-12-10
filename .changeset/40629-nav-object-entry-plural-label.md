---
'@objectstack/spec': minor
'@object-ui/console': minor
'@objectstack/console': minor
---

feat(ui): a menu entry for an object that has no label of its own shows the object's plural label ("Companies"), not its singular ("Company")

Clause-②: no
Metadata-protocol: semantic

Who sees it: everyone using an app whose menu lists an object without writing a `label` for it. Both `npm create objectstack` templates (Starter and Blank) do that, and so does an app built from a blueprint.

- **Before:** an unlabelled `{ type: 'object', objectName: 'x_company' }` menu entry showed the object's `label`, "Company", while the list page it opens was titled "Companies". A new Starter project's menu read Company / Contact / Article / Task / Note.
- **Now:** the entry shows the object's `pluralLabel` ("Companies"), in the viewer's language, or its `label` when the object declares no `pluralLabel`. A new Starter project's menu reads Companies / Contacts / Articles / Tasks / Notes, with no change to the template. An entry that names a view with no label of its own shows the same plural. The ⌘K command palette's menu rows, `nav:menu` and the Studio's menu preview show the same text. Rows that stand for one record keep the singular: a recent record on Home, a recent record in the command palette and a record in the favourites list still say "Contact".
- **`@objectstack/spec`.** The `label` description of a navigation item now says so: an absent label shows the view's label for an entry that names a labelled view, else the object's plural label (`pluralLabel`, else `label`), else the dashboard's, report's or page's label. The view, dashboard, report and page cases are unchanged.
- **Unchanged:** a `label` you write is shown as written. Nothing is stored: rename an object's `pluralLabel` and the menu shows the new name on the next load.

Nothing to do on upgrade. To keep the singular in a menu, write the entry's `label`.
