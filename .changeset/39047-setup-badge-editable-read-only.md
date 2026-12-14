---
'@object-ui/app-shell': patch
'@object-ui/i18n': patch
---

fix(setup): the header badge reads Editable or Read-only, from what the page lets an administrator do

Clause-②: yes (widening)
Metadata-protocol: none

The badge beside a Setup object's title used four words (在此配置 / Configured here, 系统管理 / System-managed, 平台预置 · 可编辑 / Built in · editable, 由账号系统维护 / Via identity service, plus 只读 · 审计日志) whose meaning was unclear, and 用户 said 由账号系统维护 while offering 创建用户. It now reads 可编辑 / Editable or 只读 / Read-only. Editable means the object's resolved affordance allows create or edit, or the page offers a primary list action (Create team, Invite user); otherwise Read-only. The tooltip keeps the bucket's explanation as the reason. New keys `managedByBadge.editable.short` and `managedByBadge.readOnly.short` in every language pack; the bucket `short` labels are kept, no longer read.
