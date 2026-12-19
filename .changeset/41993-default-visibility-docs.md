---
'@objectstack/skills': patch
---

docs(skills): objectstack-data says where an installed app object's default visibility is set

Clause-②: no — docs and skills text only; no accept set or public surface changes
Metadata-protocol: none

`objectstack-data`'s `### Object Definition` gains one rule. The default record visibility of an object an installed app ships is set in Setup → Access Overview, or through that page's door, `PUT /api/v1/security/object-default-visibility/OBJECT` with `{ "sharingModel": "private" }` (a value wider than the app's adds `"confirmWidening": true`, and `null` restores the app's). It is not set by copying the object, and not by saving `sharingModel` on the object's `object_extension`: every metadata door refuses a changed value there.

The docs describe the same rule. [Object extensions](https://objectstack.ai/docs/data-modeling/object-extensions#default-visibility) covers the key on the paired `.custom` package's extension: its three values, who may set it, that a value equal to the app's is not stored, and that an unreadable value serves the object `private`. The [administrator guide](https://objectstack.ai/docs/permissions/administrator-guide#change-who-sees-an-apps-records-by-default) covers the Setup page and its API: the confirmation a widening needs, the objects that take no change, the `group` and `isolated` postures, and restoring the app's value.

Text only. Nothing an author can write changes.
