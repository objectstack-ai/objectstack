---
'@objectstack/cli': patch
---

fix(cli): `os migrate meta --write` writes the 19.0 → 19.1 layout edits into apps built the way the scaffold builds them

Clause-②: no
Metadata-protocol: none

On an app that seeds its objects with `defineSeed` and builds its fields with `Field.lookup` / `Field.masterDetail`, `os migrate meta --from 19.0 --write` left nearly every edit to be made by hand. Where the app also translated a related list's title or a line-item table's heading, the command restored every file it had written. It now writes these edits, and a second run finds none of them left. On the 19.0.0 showcase app it writes 22 of 22 changes, where it wrote none before.

- An object passed to `defineSeed` of `@objectstack/spec` no longer counts as a second use of that object, so its edits are written. A function of your own with the same name, or any other second use, still leaves the edit to you.
- A field built by a `Field.*` helper that takes a config object is edited in that config. `Field.select`, `Field.user` and `Field.autonumber` rewrite what they are given, so their edits are still listed for you. So is the removal of a key the helper writes itself, such as `max` in `Field.rating(5, { max: 10 })`: without it the field would be built with `max: 5`.
- A title that moves from a child's field to its parent, with its translations, is written at both ends or at neither.
- A group added to an object's `fieldGroups` is written after the ones you have. Your own entries and comments keep their text.
- When the check after a write reports a change at a place the write did not name, only that conversion's edits are put back. Before, every file was restored.

The report now lists a moved key at the line it was removed from, and under the file it went to. In `--json`, such an entry in `write.written` carries `movedFrom`. Nothing to migrate.
