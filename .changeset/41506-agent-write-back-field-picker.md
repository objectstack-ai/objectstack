---
'@objectstack/spec': patch
'@objectstack/platform-objects': patch
---

fix(spec): Studio's agent form lists the write-back object's fields in its Field picker

Clause-②: no
Metadata-protocol: none

The agent form declared `writeBack` as a bare composite, so the Studio editor found no object to bind its field picker to: the Field picker offered only "None", and an agent with a write-back target could be saved only from the Source tab. The form now declares the composite's two rows, an Object picker and a Field picker that depends on it, so the editor binds the picker to `writeBack.object` and lists that object's fields. The picker lists every field of the object; publish still refuses a field that is not text, textarea or markdown, with the reason. The form's Object and Field rows are translated in zh-CN, ja-JP and es-ES.

Nothing an author can write changes: `writeBack` keeps its two keys, and an agent with a write-back object and no field is still refused.
