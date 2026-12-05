---
'@objectstack/lint': patch
---

fix(lint): `os validate` and the publish gate refuse a knowledge source `affinity` entry whose field does not point at the object its caller fact names

Clause-②: no
Metadata-protocol: none

Each `source.affinity` entry of a knowledge source compares its `field` with a fact about the person asking, so the field must hold that kind of id: for `caller: 'user'` a `user` field or a lookup to `sys_user`, for `caller: 'business_unit'` a lookup to `sys_business_unit`. Any other field holds a value that is never the caller's, so the entry matches no hit and the source is ordered as if it had no `affinity`. The metadata API's save door already refused such an entry. New rule `knowledge-source-affinity-field-not-caller-target` (`error`) now refuses it in `os validate`, `os build` and `os lint`, and at the runtime publish gate, which is what judges a source a package ships or code registers, with the save door's words: the message names the entry, the field and what it points at; the fix names a field of the right kind, or the `caller` that matches the field (for a `nearest` entry on a field that points at `sys_user`, a `boost` entry with `caller: 'user'` and `places`).

Only a field that `metadataFields` lists and the object declares is judged: an unlisted field is still refused by the schema, a field the object does not have is still reported once as `knowledge-source-field-unknown`, and a system column the platform adds is not judged. `os explain knowledge-source-affinity-field-not-caller-target` describes the rule.
