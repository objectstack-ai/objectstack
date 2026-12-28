---
'@objectstack/core': patch
---

feat(core): one place says when a long list of values is sent as one bound value

Clause-②: no
Metadata-protocol: none

`longListAsOneValue(dialect, members, numericColumn)` and `LONG_LIST_MEMBERS` (1,000). For a list longer than that, on PostgreSQL and SQLite, it answers the one value to bind and the test to write. For a shorter list, another dialect, or a list with a member that would not compare the same way, it answers nothing, and the caller writes the list as before. The SQL driver and the analytics read-scope compiler both ask it.
