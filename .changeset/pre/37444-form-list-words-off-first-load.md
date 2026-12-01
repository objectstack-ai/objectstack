---
'@object-ui/app-shell': patch
'@objectstack/console': patch
---

perf(app-shell): every Console page stops loading the Studio designer's English strings before its first screen

Clause-②: no
Metadata-protocol: none

Since the Studio forms list gained its "On" column, every Console page fetched the Studio designer's string table (about 81 KB gzip in two files) before its first screen, though only that list shows the words. The column's words now load the first time the column draws. By then the Studio list has already loaded the same strings, so they show at once.

Nothing a user sees or saves changes. Nothing to migrate.
