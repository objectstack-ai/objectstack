---
'create-objectstack': patch
'@objectstack/cli': patch
'@object-ui/app-shell': patch
---

Clause-②: no
Metadata-protocol: none

A new project now boots with the approvals service. The blank `create-objectstack` template and `os init -t app` add `'approvals'` to `requires`, so a fresh project's Workbench reads 首页 · 审批 · 任务 · 备忘 and 审批 opens the approvals inbox, as on a hosted environment. On a stack without the approvals service, the Workbench home no longer draws its 待审批 column or counts approvals in its greeting: it follows the Workbench menu, which drops 审批 there.
