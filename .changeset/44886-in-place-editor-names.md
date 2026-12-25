---
"@object-ui/fields": patch
"@object-ui/plugin-detail": patch
"@object-ui/plugin-view": patch
---

The editor opened by a click on one value of a record page has its field's name, and an `object-view` element's delete question names what goes with the rows.

- **An editor opened in place takes the field's label as its accessible name**, for every field type, as the whole-record edit does. A screen reader used to read no name, or only the placeholder ("Search…", "YYYY/MM/DD"). An upload button says the label and its own text, and the boxes of a location or an address keep their own names inside a group with the field's name. The input also says that its field is required, and reads the server's reason when a save is refused.
- **The delete question of an `object-view` element on a page names the objects whose records are deleted too**, for one row and for selected rows, as the object's own list does.

Clause-②: no
Metadata-protocol: none
