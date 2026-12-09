---
'create-objectstack': patch
---

feat(create-objectstack): a new project starts from the Starter app or blank, and `-t blank` is now empty

Clause-②: no
Metadata-protocol: none

<!-- adr-0087: not-required (no-migration-prescription) only the scaffolder's `--template blank` answer changes which files a new project starts with; no authorable metadata key, accepted value, stored row, export or type changes, and an existing project is not touched -->

**BREAKING** for a script that runs `npm create objectstack -- -t blank` (or `--template blank`) and expects the companies, contacts and help articles: it now gets an empty app.

Who sees it: someone running `npm create objectstack`, and any script that passes `-t blank`.

- **Before:** there was one template, `blank`, and it scaffolded companies, contacts and help articles from a hand-kept copy of the platform's Starter app, which a parity test held to the example package.
- **Now:** on a terminal the scaffolder asks how the project starts: **Starter app (recommended)** or **Blank**. `starter` is the platform's Starter app as source, generated at build time from `examples/app-starter` itself (its `src/` laid over the project shell, its names moved onto the project's namespace and package id), with the member permission set a project adds, sample companies and contacts, and the Overview dashboard; the hand-kept copy and its parity test are gone. `blank` is an empty app with the platform's tasks and notes in its menu and every `src/` directory an empty barrel. The README, the "Your project starts with" summary and the project's test follow the choice. `--template starter|blank` answers without asking.
- **Changed meaning:** `-t blank` (and `--template blank`) used to scaffold the companies, contacts and help articles; it now scaffolds the empty app. A script that wants the previous project passes `-t starter`, or names no template.
- **Unchanged:** a run that is not on a terminal (a script, CI, a pipe) and passes no `--template` gets the Starter's companies, contacts and help articles, as it did before.
