---
'@object-ui/plugin-form': patch
---

fix(plugin-form): a line's lookup column takes several records where its field does, and a line added early still gets its fixed defaults

Clause-②: no
Metadata-protocol: none

In a line grid, the column of a lookup field with `multiple: true` took one record only, and a line that already held two showed the word `undefined`. The column now takes several records, as the field does on the child's own form, whether the column is derived or listed by name. A column that declares its own `type` still supplies its own `multiple`.

In a master-detail form, a line added in the first moment, before the schema of the line object had arrived, never got the object's fixed defaults, so an amount built on one, and the total, stayed 0. Each cell still empty now takes its default once the schema is there. What a person typed meanwhile is kept, and a line nobody typed in is still not saved.
