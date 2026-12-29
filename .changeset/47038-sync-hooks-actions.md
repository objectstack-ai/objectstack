---
"@objectstack/cli": minor
"@objectstack/spec": patch
---

feat(cli): `os pull` and `os push` carry hooks and actions, with the script as text

Clause-②: yes (widening)
Metadata-protocol: added

A syncable package (`syncable: true`) may now hold hooks and actions, one definition each: `hooks/NAME.hook.ts` and `actions/NAME.action.ts`. The script is text in the definition's `body`. A script written or edited in Studio comes back with `os pull` line by line.

- A hook runs on objects of the package, and an action with `objectName` belongs to one. Another name is refused at its file and line before anything is sent.
- The plan of `os push` names each script that is new or changed, what it may use, and whether it runs as the system. It does so for the actions inside an object file too.
- Studio no longer says that hooks and actions do not sync: a server's package row lists both in `syncedTypes`.
- A text of several lines that `os pull` or `os migrate meta --write` writes into a file is now a template literal with its lines as lines, not one line with `\n` in it. A text that was a template literal stays one.

Nothing to migrate. A package that kept its hooks or actions in a second package may leave them there.
