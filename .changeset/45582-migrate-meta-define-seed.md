---
'@objectstack/cli': patch
'@objectstack/spec': patch
---

fix(cli): `os migrate meta` reads the datasets an app writes with `defineSeed`

Clause-②: no
Metadata-protocol: none

A dataset written with `defineSeed(object, dataset)` that the current version refuses, for example `locale: ['zh_CN']`, was left out of `os migrate meta`: the command listed nothing for it, `--write` changed nothing, and the app still did not load. The same dataset written as a plain object in `data` was listed and written.

The command now lists such a dataset at its place (`data[0].locale[0]`), and `--write` edits it inside the `defineSeed` call in your file. The rest of the file keeps its text, and the object name and defaults that `defineSeed` adds are not written into it. Where the edit cannot be placed safely, for example a value that comes from a spread, a shared variable or a computed string, the change is listed with its reason and the file is left as it is.

The report no longer ends on a plain "Migrated stack is schema-valid" while `defineSeed` or `defineStack` still refuses a definition for a rule of its own that no upgrade step repairs, for example a record key the object has no field for. It then says how many definitions are still refused and to run `os validate`. The `--json` output is unchanged: its `schemaValid` is the stack schema's answer.

The refusal of a locale that is not a BCP-47 tag no longer tells you to correct the `locale` of a `defineSeed` dataset by hand: it names seed datasets among what `os migrate meta --from 18.1` lists. A dataset that loads today is read as before. Nothing to migrate.
