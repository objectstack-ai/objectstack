---
'@object-ui/app-shell': patch
---

Setup → a position's 「只加单项权限」 now offers the same objects as the permission-set page's 「添加对象」: no platform object (none of the `sys_`, `cloud_` or `ai_` tables, so no key or token store) and not the all-objects entry. When two offered objects share a label, each shows its API name beside it.
