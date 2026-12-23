---
'@object-ui/i18n': patch
---

fix(i18n): the last Chinese messages lose the stray space around a name

Clause-②: no
Metadata-protocol: none

18 more Chinese messages no longer put a space around a Chinese name: the public forms page, the connector connections page, the linked accounts page and the import dialog. For example 「客户反馈已打开：访客可以填写。」 and 「断开企业微信？」. A name in Latin letters keeps its space, as in 「断开 Salesforce？」. Traditional Chinese, which is generated from the same text, follows. Only the text changed. Nothing to migrate.
