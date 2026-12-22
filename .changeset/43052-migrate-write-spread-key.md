---
'@objectstack/cli': patch
---

fix(cli): `os migrate meta --write` names the spread that keeps an edit back, and writes into literals with no trailing comma

Clause-②: no
Metadata-protocol: none

- **A key that a spread would bring back is left to you, with the spread named.** In `{ ...base, relatedList: true }`, where `base` carries `relatedList` too, removing the key would only uncover the value of `base`. The command used to write the edit, find the key still there, and put the edit back without saying why. It now leaves that one site from the start and lists it as `[spread]`, with the spread and its line. A spread whose keys the command cannot read, such as `...makeBase()`, is treated the same way. The other sites of the same conversion are still written.
- **A key or an entry is now added to a literal with no trailing comma.** When a new line went after a last member such as `label: 'Deal'`, the edit was refused as `[entangled]` or `[layout]`, "overlaps another site's edit". A config laid out like JSON lost most of its edits this way. The member now takes its comma and the new lines follow it.
- **`--json` no longer lists sites as written when nothing was.** When the command restored every file (`write.status` is `restored`), or stopped before it changed one (`unwritten`), `write.written` and `write.files` still listed the planned sites, and `write.range` could still say `written`. Both lists are now empty. Each of those sites is in `write.manual` with the kind `unverified` and the reason, and so is the declared protocol range in `write.range`.

Nothing to migrate. A script that read `write.written` without checking `write.status` now gets the true list.
