---
"@objectstack/cli": patch
---

fix(cli): `os pull` stops for a key that sees only part of the menu, and says what each side changed

Clause-②: no
Metadata-protocol: none

Four things that a full trial of `os pull` and `os push` on one package showed:

- **A key without `manage_metadata` stops both commands.** The server serves its owner a menu without the entries they may not open, and a pull used to take those entries out of the files; the next push then took them off the server. The check asked a door that does not answer API keys, so it never stopped anybody.
- **A conflict lists what each side changed.** The advice was to keep one side, which lost a change when a block between the marks held several, such as a renamed field among fields that were moved in Studio. It now says to put both sides together.
- **Files that differ from the server are listed after a pull.** After `git checkout` of an older commit the command said that the files hold everything, and the next push undid what was changed in Studio. It now names each difference and says how to take the server's side.
- **A reformatted file takes the server's change alone.** A formatter or Windows line ends used to put conflict marks around the whole file, although nothing in it was changed.

Nothing to migrate. A script that runs either command with the key of a person who lacks `manage_metadata` now gets exit code `1`: give that person the capability, or use another key.
