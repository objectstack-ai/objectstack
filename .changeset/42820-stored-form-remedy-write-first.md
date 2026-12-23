---
"@objectstack/metadata-protocol": patch
---

fix(metadata-protocol): the way out printed for a stored form that holds the protocol-19 upgrade writes the form first, through a door protocol 19 accepts

Clause-②: no
Metadata-protocol: none

Who sees it: an administrator whose database still holds a form saved on 18.x as a flattened view row (`{ object, viewKind: 'form', type, sections }`, no `config`), or as a view container named apart from its object. `os migrate stored-forms`, the preview of `os migrate protocol --to 19` and, for the flattened row, the line the server logs when a public form door meets it, all name the steps that clear the row.

- **Before:** the steps deleted the stored row first and then saved the form with `PUT /api/v1/meta/view/NAME` and `viewKind: 'form'`. A protocol-19 server accepts the delete and refuses that save with `422 INVALID_METADATA`, so the stored form was gone and nothing replaced it.
- **Now, a flattened row:** save the form with `PUT /api/v1/meta/form/OBJECT.KEY?package=PACKAGE`, where `PACKAGE` is a package that accepts saves and the body is the row's own without `viewKind`, then delete the row. A refused save leaves the stored form where it was. A running server prints these steps alone. The two commands also run before the upgrade, when an 18.x server may still serve the database, so they add the steps that server accepts, marked as such: it has no `form` door, and its save through the `view` door replaces a row that is already named `OBJECT.KEY`, which must then not be deleted.
- **Now, a container:** its forms are saved under their own names before the container is deleted, or saved again without them. A form with a public link is saved without its `sharing` at first and again with it at the end, because the container holds that address until it lets the form go (`409 FORM_ADDRESS_TAKEN`).
- **Now, a form that must be corrected by hand** (a body the server cannot read, or one the `form` schema refuses): the steps save the corrected form at the `form` door first, then let the old row go, then save the public link. Before, they said to save the view again with the form corrected, which protocol 19 refuses with `422 INVALID_METADATA`, corrected or not. A container whose package accepts no save keeps its list views as their own items.
- **The steps for 18.x are printed only where the switch is not known to have run.** `os migrate stored-forms` and the preview read the recorded switch (`sys_migration`, `adr-0159-form-type-switch`); on a database that has switched they name the steps protocol 19 accepts and no others.
- **The server's line** no longer says that the row holds the upgrade to the next protocol major: a server that prints it runs protocol 19 already.

Which rows hold the upgrade, and what the upgrade does with each row, is unchanged. If you followed the old steps on protocol 19 and the save was refused, save the form at the `form` door above from your copy of its body.
