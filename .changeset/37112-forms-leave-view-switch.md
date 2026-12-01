---
'@objectstack/spec': patch
'@objectstack/cli': patch
'@objectstack/lint': patch
'@objectstack/metadata-core': patch
---

feat: forms leave `view` — the protocol-19 form move and its switch command (ADR-0159 card ⑤b, part 1)

Clause-②: yes
Metadata-protocol: none

**Sources.** `os migrate meta --from 18` moves each form a stack authors in `views[]` — a container's `form`, a `formViews` entry, a `viewKind: 'form'` item — to `forms[]`, under the name it is served as today, its binding lifted to `object` and its body at the top level, with its `sharing` block, switch and `overrides` declaration as written (conversion `view-forms-to-form-items`). An internal record form (a record-form slot, no public link, no `type: 'form'` action that opens it, no `overrides`) is deleted: New and Edit lay a record out by the object's field groups. A form that declares a public link, switched on or off, is never deleted, and an item that declares `overrides` always moves. A container left with no member is removed. A translation bundle's `objects.OBJECT._views.KEY.title` and `.submitBehavior` move to `forms['OBJECT.KEY']` for each form that is a `forms[]` item after the move (conversion `translation-view-form-tails-to-forms`); `label` and `description` stay. What the move cannot decide — a form whose `data.object` disagrees with its container, a non-object `data` binding, a key a `form` item does not carry, a name `forms[]` already holds, an unreadable body, two forms on one public address, a moved override for `os validate`, the translation tails of a form left in `views[]` or named by no `forms[]` item, a translation tail `forms` already holds, a `_views` label of a moved form — is left in place or moved as written and listed per site by `os migrate meta`. The two semantic entries are `view-forms-move-to-form-type` and `translation-form-tails-move-to-forms`.

**Stored rows are not rewritten by the conversions.** `view-forms-to-form-items` and `translation-view-form-tails-to-forms` are on the stored seam's `STORED_ROWS_NOT_REWRITTEN`: a stored `view` row keeps its forms, read through the projection, and a stored translation row keeps the `_views` tails those forms are read through. The artifact forward door (`@objectstack/metadata-core`) refuses both by id too, so an installed package keeps its forms in `views[]`, read through the projection, until the deployment switches.

**`os migrate protocol --to 19`** is the deployment's switch. It previews by default (the stored-form census, and whether the deployment can switch; exit 1 when a row holds it, each row with the action for its cause). `--apply` runs the stored-form ceremony all or nothing, runs the census again, and only when nothing is left to move or remove records a verified `sys_migration` row, `adr-0159-form-type-switch` (`FORM_TYPE_SWITCH_MIGRATION_ID` in `@objectstack/spec/system`). A held run writes nothing, the marker included; a database whose driver cannot roll back is refused first.

`form-view-modal-size-removed` now applies after the move (its result over sources is unchanged; its notice names the form's address on 19). `@objectstack/lint` adds `shippedFormNames` (what a package ships as `form`, in either type, through the projection) and D7-b's rule `form-override-base-ships-no-form` with its remedy, which `os validate` prints for an override of a form its base does not ship: remove the item, or correct the name.
