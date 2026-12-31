---
'@object-ui/plugin-grid': patch
---

fix(plugin-grid): the import preview names a column of the lines as the mapping step does

Clause-②: no
Metadata-protocol: none

- With a saved mapping whose file brings documents with their lines, the preview showed a line's column under its bare label, so a document's "Name" and a line's "Name" had one heading. The preview now names the line's object first, as the mapping step does ("Order line · Name").
- The row errors of such an import, in the check, in the result and in the file of failed rows, name a field of the lines the same way.
- An import without lines is unchanged.
