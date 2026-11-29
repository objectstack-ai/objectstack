---
'@objectstack/spec': minor
'@objectstack/plugin-security': patch
---

feat(security): the access explanation names the channel that opened each field

Clause-②: yes
Metadata-protocol: added

The `fls` layer of the access explanation (`/api/v1/security/explain`, `ISecurityService.explain`) gains an optional `fieldChannels` list. For each field of the object it names the channel that cast the winning read vote and the one that cast the winning edit vote, with the permission sets that cast it:

- `own_row`: a set's own field row opens the field, and no held set's row closes it;
- `other_set_row`: a set's row opens it while another held set's row closes it, so that set re-opens a field the other hides;
- `view_all_fields`: no row opens it and a set's `viewAllFields` bit casts the read vote (read only, never an edit channel);
- `default`: no held set names the field, so it follows the object grant.

View All and Modify All are not channels: they cast no field vote. `read` / `edit` is present only where the field merge kept that vote open: a field a row hides carries no `read` entry, a field a row locks carries no `edit` entry, a capability gate or the delegator closes the axis it closes, a field served only through its masking rule carries no `read` entry, and a computed field the caller is not served whole carries no `edit` entry (the write gate refuses a payload naming it). A write-only row on a stored field reports an `edit` channel with no `read`. Whether the object grant allows the operation is the `object_crud` layer's answer. When a field one held set hides is readable through another set, the layer's `detail` names the field and that set.

The explanation is read-only: enforcement is unchanged. Existing consumers keep parsing, because the key is optional. `PermissionEvaluator.fieldVoteSources(object, sets)` (`@objectstack/plugin-security`) is the vote source the explanation reads: the sets behind each field vote, from the same vote functions the field merge uses.
