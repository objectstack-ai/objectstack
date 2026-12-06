---
'@object-ui/i18n': patch
'@objectstack/spec': patch
'@objectstack/platform-objects': patch
---

fix(i18n): Studio names a report's stored type "Report format" (报表格式), apart from the report builder's "Report type"

Clause-②: no
Metadata-protocol: none

Studio's report inspector called the stored layout (tabular / summary / matrix / joined) "Report type" / 报表类型, the same field name the report builder uses for its analysis kind (Current state / 现状分析). An admin read 汇总 on one screen and 现状分析 on the other under one field name. Studio's field now reads "Report format" / 报表格式; the builder keeps "Report type" / 报表类型. The zh metadata form's report `type` row reads 报表格式, and its help line names the four formats as the inspector does: 表格、汇总、矩阵或联合. The Studio report list's served `type` column heading follows: the spec's report list layout and the report form's `type` field label read "Report format" (help line "Report format: tabular, summary, matrix or joined."), and the platform zh-CN metadata-forms pack reads 报表格式 (help 报表格式：表格、汇总、矩阵或联合). No stored value or key changes.
