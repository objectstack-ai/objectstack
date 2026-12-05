---
'@objectstack/cli': patch
---

fix(cli): `os migrate meta --write` no longer skips the stock generator's object modules as `not written [shared]`

Clause-②: no
Metadata-protocol: none

Who sees it: a developer upgrading a project whose modules have the shape `os generate` writes, `export const X = …;` followed by `export default X;`.

- **The edit is now written.** `--write` counted the `export default X;` line as a second use of `X`, so it left each edit in such a module for hand edits, reported as `not written [shared]`. That line only hands the module's value out. Now it counts as an export, like `export { X }`.
- **A real second use is still refused.** If another module imports `X`, by name or as the default, and reads it, or the module reads `X` again itself, the edit stays `[shared]` and is listed for a hand edit.
