---
'@objectstack/plugin-security': patch
'@object-ui/app-shell': patch
---

fix(security): "check a person's access" names the permission set whose row rule narrows the records, instead of saying everyone can see and edit them by default

Clause-②: no
Metadata-protocol: none

The explain answer's `rls` layer now lists, as `permission_set` contributors, the held sets whose own row-level-security policies narrow a read or export. They are read from the same policy collection the read door compiles its row filter from. The field was already in the contract and was always empty before. A narrowing no held set authored (the tenant wall alone, or an object's declared default row scope) names no set. A View All bypass and write questions name none.

Setup → Access overview → "check a person's access" uses those contributors for the object-level "which records" line. A member whose set hides other people's tasks now reads 「能查看哪些记录：只有权限集「示例贡献者」的行级规则放行的记录。」 instead of 「按默认：所有人都能看和改」. An answer with no such contributor reads as before.
