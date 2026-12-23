---
'@object-ui/i18n': patch
---

fix(i18n): the Chinese required-field error in an action dialog has no space after the field's name

Clause-②: no
Metadata-protocol: none

An action dialog submitted with a required field left empty read 「组织名称 为必填项」, with a stray space. It now reads 「组织名称为必填项」, and Traditional Chinese, which is generated from the same text, reads 「組織名稱為必填項」. Only the text changed. Nothing to migrate.
