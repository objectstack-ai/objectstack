---
'@object-ui/app-shell': patch
---

fix(studio): a permission set's Objects table no longer cuts off the Fields column

In Studio, a permission set's Objects table was wider than the page at a 1440 px window, so the last column's "All visible" or "2 fields restricted" was cut off at the edge. Where the table has less than 1280 px, its columns now stand closer together and headings and that summary may wrap between words, so the whole table shows from a 1280 px window on. Setup draws the same table and follows the same rule.

Clause-②: no
Metadata-protocol: none
