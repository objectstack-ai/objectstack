---
'@objectstack/plugin-sharing': minor
'@objectstack/plugin-security': minor
'@objectstack/spec': patch
---

fix(sharing)!: on an object that declares `sharingModel: 'public_read_write'` and has an owner field, deleting a record follows the record's owner, as it already does on a private object

Clause-②: yes (narrowing)
Metadata-protocol: semantic
Skills-docs: follow-up #39217

Everyone who may edit such a record still may; only delete changes. A record of such an object can now be deleted by its owner, by a manager above the owner in the role hierarchy, and by a user holding Modify All on the object. A record with no owner can be deleted only by a Modify All holder. An app-authored row-level delete policy that admits a caller still lets that caller delete, as on any owned object. Who created the record no longer decides. The same rule answers a delete by id, a delete by filter (each matching row is judged on its own), a cascade delete of child records, and the permanent delete of a record from the recycle bin; restoring or purging a recycle-bin entry is unchanged. `security/explain` reports the same answer for delete.

**BREAKING** for three groups of users on such an object:

1. A member who created a record that someone else now owns can no longer delete it (they still can edit it). Reassigning the record back, or asking its owner, a manager above the owner, or a Modify All holder, is how it gets deleted.
2. A user whose organization membership role is not one of the built-in roles (a custom role string, so the platform's "only the creator deletes" floor never applied to them), and a session with no organization at all, could until now delete any record of such an object; they now delete only the records they own, like every member.
3. On a deployment with a single organization, or one whose organizations are walled with unbounded admin rights suppressed, organization owners and admins hold the administrator set without Modify All. They could until now delete any record of such an object; they now delete only the records they own or manage, exactly as on a private object. A deployment that wants its admins to clean up colleagues' records grants Modify All on the object, or the full-access admin set. The first platform administrator is unaffected.

External users follow the same rule as members. Where an external user's permission grant speaks for the object, the external owner of a record can now delete it and an external creator who no longer owns it cannot; where it does not, nothing changes (the object already behaves as private for them).

Objects that declare `public_read_write` without an owner field (a federated object whose owner field is only the platform's anchor, with no column behind it, among them), platform objects that declare no sharing model, and detail objects controlled by their parent keep today's behaviour. No metadata key, value or type changes and no stored metadata is refused.

<!-- adr-0087: not-required (no-migration-prescription) no key, value or metadata type is removed or renamed: what changes is who may delete a record of an owned public_read_write object, which no metadata rewrite can migrate -->
