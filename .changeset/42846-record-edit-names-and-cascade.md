---
"@object-ui/plugin-detail": patch
---

The record page names its inputs, and a related tab's delete question names what goes with the rows.

- **Every input of the record page's edit session has its field's name.** In the sections and in the highlight strip an input was drawn beside its label without a link to it, so a screen reader announced a bare "edit" or read the placeholder. The input now takes the label as its accessible name. A picker says the label and the picked record, and the two boxes of a location keep "Latitude" and "Longitude" inside a group with the field's name. An input also says that its field is required, and reads the server's reason when a save is refused.
- **The delete question of a related tab names the objects whose records are deleted too**, for one row and for selected rows. It is the question that the object's own list and record page ask, with the same title.

Clause-②: no
Metadata-protocol: none
