---
'@objectstack/skills': patch
---

docs(skills): `objectstack-platform` says that hooks, actions and `logic/` functions of a syncable package sync

Clause-②: no
Metadata-protocol: none
Skills-docs: updated here

Text only. Nothing an author can write changes, and no check is added.

- `references/operations.md` § Syncable packages no longer says that hooks stay in `src/`. It lists hooks and actions among what a syncable package holds, names their files (`hooks/NAME.hook.ts`, `actions/NAME.action.ts`) and their types (`Data.Hook`, `UI.Action`), and says that a hook's `object` and an action's `objectName` name objects of the package.
- The script is text in `body`, which comes back from Studio with `os pull`, or `handler` names a function imported from the package's own `logic/`: `os push` checks its types and bundles it, and `os pull` never writes `logic/`.
- Flows, pages, jobs and other code still stay in `src/`.
- The server order of `os pull` / `os push` follows the commands: `--url` or `OS_RUNTIME_URL`, else the server the project keeps from its first sync, then the one of `os environments use-runtime`, then the one of `os login`.
- The order of commands names `os validate`: it finds what a push would refuse in the files, with no server or key, and `os build` leaves the package out.
