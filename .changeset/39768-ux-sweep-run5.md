---
'@object-ui/i18n': patch
---

fix(i18n): Studio's validation rule types read in Chinese, and zh-CN says 岗位 for a position everywhere

Clause-②: no
Metadata-protocol: none

In a zh-CN Studio, the validation rule-type picker no longer starts three entries in English: 「State machine」, 「Format」 and 「Conditional」 now read 状态机, 格式 and 条件规则, like the other types in the same list. "JSON schema" keeps its proper name.

Two zh-CN sentences that still said 职位 now say 岗位, the word Setup's navigation, Create User and the invite dialog's field use: the delegated-admin scope note in Studio and the action dialog's incomplete-placement message. zh-Hant keeps 職位, the converter's word for 岗位.
