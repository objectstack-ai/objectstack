---
'@object-ui/i18n': patch
---

fix(i18n): Chinese messages have no space around the name of a thing

Clause-②: no
Metadata-protocol: none

About 126 Chinese messages put a stray space between a name and the words around it, such as 「客户管理 已启用」, 「已转签给 王工」 and 「确认删除 客户管理」. They now read 「客户管理已启用」, 「已转签给王工」 and 「确认删除客户管理」, and Traditional Chinese, which is generated from the same text, follows. The space stays around a number, a date, a currency code, an email address, a file name and an API name. Only the text changed. Nothing to migrate.
