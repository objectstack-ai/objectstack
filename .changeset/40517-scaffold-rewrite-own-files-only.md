---
'create-objectstack': patch
---

fix(create-objectstack): scaffolding into a folder that already holds source leaves that source untouched

Clause-②: no
Metadata-protocol: none

`create-objectstack` run in a directory that already had files under `src/` moved its template's identity onto the project across every `.ts` file there, the person's own included: a `biz_` name (the Starter) or a `blank_` name (the Blank) in their code was renamed to the new project's namespace, and a `com.example.starter` or `com.example.blank` package key was renamed too. The identity move now reads and rewrites only the files the scaffold itself wrote; every other file stays byte-identical, and its stale-name check no longer reads them either.
