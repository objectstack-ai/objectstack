---
"@objectstack/lint": patch
---

Clause-②: no
Metadata-protocol: none

`visibility-root-mislayered` no longer warns on `visibleWhen: "data.…"` where `data` is bound: on a page element whose `dataSource` is `{ provider: 'api', … }`, and on every element nested in it. There `data` is the answer that the source read, and the predicate works in the console. With `--strict` (`os lint`, `os validate`) this warning failed the run. An element beside such a source, or with an object data source, still gets the warning.

The rule now reads the root from the parsed predicate, not from its text. So the same warning also comes for `(data).total > 0`, `data['total'] > 0` and `data.?total` on an element where nothing binds `data`, and for the same spellings of `record` on a form that edits metadata. These were silent before, and they never worked. If you wrote one of them, read the page's row through `record.`, or put the `api` data source on the element or around it. The finding is a warning: it refuses no save, and it fails `os lint` or `os validate` only with `--strict`.

A `data.x` inside a string, and a loop variable named `data` (`record.lines.exists(data, data.qty > 1)`), no longer count as the root.
