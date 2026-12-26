---
'@object-ui/app-shell': patch
'@object-ui/i18n': patch
'@object-ui/plugin-list': patch
---

feat(ui): an administrator creates a field from the list it is missing on

Clause-②: yes (widening)
Metadata-protocol: none

- "Add column" on a list ends with "New field" for an administrator who may author metadata. It turns on Design mode and opens a form in place: name, description, type and options.
- The column is drawn at once, marked "Not saved". "Save" writes the field first, then the view; "Cancel" drops both. An installed app's field is stored in its customization, and its own package is not written.
- With one of your own views open, everyone gets the field and the column goes into your view.
- A name the object already has is refused, and a field the list does not show can be shown instead.
- On the generated "All records" list of an object without a view, creating a field also keeps that list as a shared view: the columns it showed and the new one.
