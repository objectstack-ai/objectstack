---
'@objectstack/metadata-protocol': patch
'@objectstack/cli': patch
---

fix(cli): `os migrate protocol --to 19 --apply` writes each moved stored form without the old `data` binding, and never switches over a form the runtime would serve invalid

Clause-②: no
Metadata-protocol: none

Who sees it: an administrator upgrading a deployment whose 18.x database holds forms edited in Studio (a view's `form` or `formViews` saved with the view).

- **A moved form no longer keeps `data`.** The protocol-19 switch moved each stored form "with its body as written", and an 18.x Studio save stores a form's object binding as `data: { provider: 'object', object }`. A `form` item refuses `data` by name, so every moved form was served `valid: false` and the `form` door refused the same body. The switch now drops a plain object binding, as `os migrate meta --from 18 --write` does for a form in source; the rest of the body moves as written.
- **No switch over a form the `form` schema refuses.** The census (`os migrate stored-forms`, and the preview of `os migrate protocol --to 19`) now judges every form body the switch would write, and every stored `form` row it keeps, with the runtime's own schema. A body it refuses is listed with the site, the schema's words and the action; `os migrate protocol --to 19` then exits 1 and writes nothing, and `--apply` records no switch while one stands. `--json` carries the list as `bodyRefusals`, and `canSwitch` is `false` beside it. This includes a form served under a name the protocol-19 naming rule refuses, such as a form a container serves as `OBJECT.CONTAINER.KEY` when the container's package (none, a customization package, or any other) is not the package that owns the object: the switch renames no form, so it no longer writes one there.
- **The fix names the package.** For a stored `form` row served invalid, the action is `PUT /api/v1/meta/form/NAME?package=PACKAGE`: the save door addresses a package's row only with `?package=`. `os migrate meta --stored` does the same: its fix line for any row saved in a package (every type) now reads `PUT /api/v1/meta/TYPE/NAME?package=PACKAGE`, where it printed a door that refused the save.
- **A form whose name cannot move says what can be done.** Such a form is refused rather than renamed. Its action names the remedy that exists on the release you are running, and it keeps the container's list views: save the container again without its `form` and `formViews` (its lists, named in the action, stay where they are), or delete it when it serves no list view; then re-create each of its forms as its own form named `OBJECT.KEY`, point anything that opened the old name at the new one, and run the upgrade again.

A deployment that already switched on `19.0.0-next.4` and holds moved forms with `data`: run `os migrate stored-forms` to list them, and save each again without `data` through the door it names.
