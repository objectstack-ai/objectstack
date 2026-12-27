---
'@objectstack/objectql': patch
'@objectstack/spec': patch
---

fix(objectql): a delete refused because of a related record says which object the person may not delete

Clause-②: yes (widening)
Metadata-protocol: none

Deleting a record also deletes the records that cascade from it, each with the rights of the person who asked. When one of those was refused, the answer was the general sentence, "You do not have permission to perform this action", and named the object of the request: a person who may delete leads read that they may not, and nobody could see that the campaign members were the reason.

The refusal now says: "This record cannot be deleted because its related Campaign Member records would be deleted with it, and you do not have permission to delete them. Contact your administrator if you need access." It is written in the reader's language, with the object's translated label, and names the object that refused, however many levels down. `deleteMany` rows carry the same sentence.

- A person who cannot read the related records in the way is told that related records are the reason, and no object is named. An object with no label is not named either.
- A refusal on the record's own object keeps its sentence.
- Unchanged: which deletes are refused, the status, the `code` (`PERMISSION_DENIED`, or `FORBIDDEN` for a record-sharing refusal) and every other key of the answer. Positions and permission sets are not shown.

New operation messages, in every language the catalog has, which a deployment can override with a translation: `errors.cascade_delete_denied` (`{{dependentObject}}`) and `errors.cascade_delete_denied_opaque`.
