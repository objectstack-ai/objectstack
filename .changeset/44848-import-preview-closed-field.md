---
'@objectstack/objectql': patch
'@objectstack/plugin-security': patch
---

fix(objectql,plugin-security): the import preview refuses a row that names a field its person may not write

Clause-②: yes
Metadata-protocol: none

An import's dry run said "ready to import" for a row that names a field the person may not write, and the import then refused that row. The dry run now refuses it too, for a created and for an updated row, with the import's code (`PERMISSION_DENIED`) and its sentence, and names the field in `field`. It asks the write's own field check, so a delegator's permissions and a field permission's `when` count as they do on the write. A person who may write the field sees no change, and neither does a system context, a public form's grant or a deployment without the security plugin.

The same answer comes from `ObjectQL.validate()`, so an app's test that previewed such a row as valid now sees it refused, as its write already is.

`WriteWallVerdict` takes one more, optional argument: the rows as the caller sent them. `WriteWallRowVerdict.field` may name any field.
