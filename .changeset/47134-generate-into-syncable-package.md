---
"@objectstack/cli": patch
---

feat(cli): `os generate` writes into a syncable package, and a push is not stopped by the server's own spelling

Clause-②: yes (widening)
Metadata-protocol: none

- `os generate <type> <name> --package <id>` writes an object, a list view, an action, a dataset, a dashboard or the app into `packages/<id>/`: with the package's own namespace, bound to its own objects, named for what it holds, exported from its folder and handed to `defineStack` in the package's `index.ts`.
- A changed default, for a project that is one syncable package and has no `objectstack.config.ts`: without the flag, a type that the package holds now goes into it. An object went to `src/objects` there and a dashboard to `src/dashboards`, which nothing reads. Such a run is refused when the package holds the item already, or would not pass its check with it.
- The file is kept only when the package passes the check of `os push` with it. Otherwise the folder is put back as it was, and the reason is printed. A type that such a package does not hold is refused.
- A `--dir` inside a syncable package still writes a file for the project's config, and now says to use `--package`. It advised importing the folder in the config, which the sync commands refuse.
- A server does not keep every body as it was sent: it fills in the defaults of an action, and spells a filter's `operator` its own way (`eq` becomes `equals`). `os push` and `os pull` took that for a change made on the server: the second push of an action that leaves out `refreshAfter`, or of a list view that filters with `eq`, stopped with "The server holds changes that are not in these files", and a pull wrote the server's spelling into the file. Both commands now compare what the two sides mean, and a pull leaves the file's own wording alone.

Nothing to migrate: a file that such a run left under `src/` was read by nothing.
