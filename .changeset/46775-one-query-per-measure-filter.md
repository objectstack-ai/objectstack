---
'@objectstack/service-analytics': patch
---

perf(analytics): measures of a dataset with the same filter are read by one statement

Clause-②: no
Metadata-protocol: none

A dataset sent one statement for each measure that has a `filter`, also when several measures have the same one. A report of a quantity and a value under the same condition now reads both at once: in the lines, in each total, in a `compareTo` window, and in a balance at the same end of the period. No number changes. Two filters are the same when they are written the same, whatever the order of their keys.
