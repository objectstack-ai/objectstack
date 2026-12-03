---
'@objectstack/cli': patch
---

Clause-②: no
Metadata-protocol: none

`os migrate meta --write` no longer throws away the edits that stand on their own when part of the write cannot be made.

- A conversion that reports one move at several sites (a view's `bulkActions` removal and the `selection` additions on the actions it names) is written together or not at all. When one of those sites cannot be written (an action built by a helper the writer cannot follow), the whole pair is left, and the run names it: each site with its file and line, or why it cannot be written, and the files the pair is in. Which sites pair is asked of the chain itself, in memory, before anything is written.
- Every other edit is written and stays written: action-location renames, other views whose pairs can be written whole, and the declared `engines.protocol` range.
- The re-run over the written sources puts back only the edits it disagrees with (listed as `not written [unverified]`) and writes the rest again; only a disagreement no written edit can be tied to restores every file.
- A partial write says so on the write group's first line: `Wrote N of M mechanical change(s) into F file(s); K left because of …`.
- A `--write` that leaves any mechanical change, or the declared range, by hand now exits 1. A write that left nothing exits 0 as before.
- `--json`: `write` gains `pairs` (each pair's sites and files) when a pair was left; every existing field is unchanged.
