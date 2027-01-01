---
"@objectstack/cli": patch
"create-objectstack": patch
---

feat(cli): a new clone syncs where the last one left off, and files that git took back undo nothing unasked

Clause-②: no
Metadata-protocol: none

`os sync`, `os pull` and `os push` compare the versions that git has of a package's files with the versions that were live on the server, which its metadata history holds. For each value, the newest version that both of them had is what the two sides had in common.

- On a machine with no record of a sync, such as a new clone, a git worktree or the machine of a new AI session, a change made in Studio comes into the files and a change of the files is sent. Before this change the first command stopped as soon as the two sides differed, and only `--replace` went on. It still stops so for a key that may not read the history, which takes `studio.access`.
- When git took files back to an older version, by another branch or by `git checkout -- PATH`, `os sync` no longer undoes what people changed in Studio since. It lists these changes and stops: `os pull` brings them into the files again, and `os push` undoes them on the server and says so.
- A commit that another machine synced is no change here, and an edit on top of it is sent without a conflict.
- Only the items that changed since the last sync are read.
- Conflict marks hold only what both sides changed. What one side alone changed beside it is merged.
- A field that both sides added, in two places of an object, is in the file once. Before this change the file could hold it twice, with no mark.
