---
'@object-ui/plugin-detail': patch
---

fix(plugin-detail): a related list's count badge announces its count in the console language

Clause-②: no
Metadata-protocol: none

The count badge in a related list's header showed a number and announced it to screen readers in English ("3 records") whatever the console language. It now reads the translated pair the related list already uses elsewhere: a zh-CN console announces 「3 条记录」, and an English console says "1 record" at one record rather than "1 records". What the badge draws is unchanged.
