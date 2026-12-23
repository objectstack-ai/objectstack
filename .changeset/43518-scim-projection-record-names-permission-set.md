---
'@objectstack/plugin-auth': patch
'@objectstack/platform-objects': patch
---

fix(identity): a SCIM projection grant record names the permission set it granted, not the group mapping's id

Clause-②: no
Metadata-protocol: none

A `sys_scim_projection_grant` record was titled with the id of the group mapping behind it (`QnGAN4QZNtPRE2sk → 李雷`), and its Role column showed the same id. The SCIM projection now answers better-auth with the name of the permission set the mapping gives, so the title and the column read `sales_reader → 李雷`. The field is labelled Permission Set, in every shipped language, and its description says what it holds.

Records that exist are renamed at the next boot, when their group mapping still exists. A record whose mapping was deleted while SCIM was switched off keeps the id, because nothing stored says which permission set it stood for. No grant changes: the same people hold the same permission sets before and after.

A server on an earlier version that handles a SCIM change after this one writes the mapping id into the records it touches again. It takes no permission set away, and the next boot of this version names the record again.
