---
'@object-ui/app-shell': patch
---

feat(app-shell): Setup says when an access answer comes from the organization's adjustment, and the default visibility dialog lists who a change really affects

Clause-②: yes
Metadata-protocol: none

- **Check if someone can access** marks an answer this organization's adjustment of an installed app decides, read only from explain's read-only provenance fields: a cell the organization turned off (「权限集「CRM 销售用户」原本允许导出客户，本组织已调整为不允许。」), a set taken off a position, a set added to a position, an entry added to a set, an adjusted cell that now grants, and an adjusted or widened default visibility with the app's value (「（本组织已调整；应用默认：所有人可读写）」). With no provenance in the answer, the sentences are unchanged. The answer's first sentence now names the object, and a Chinese session says the update operation as 编辑 (「能编辑任务。」, 「不能导出客户。」); the record-level answer keeps 这条记录.
- **Access Overview** marks a position chip 已调整 when the position list's served adjustment says the organization changed it.
- **Who this really affects**: a shared panel asks the access-impact door (`POST /security/access-impact`) about the proposed change, unsaved, and lists the first page of people with what each loses or gains and the other sources that still give it (a field a person gains over a set that hides it names that set), the total, how many are unchanged, two sentences on who keeps what the change takes through another source (one among the people who change, one among the unchanged, each shown only when it is not 0), a truncated-list notice with 再显示一些, and the linkage notices (sharing rule, app still shown, delegated administrators' list, external members, a set to add that resolves nothing). The default visibility dialog shows it under its summary, and so do the save and 全部恢复 dialogs of an installed app's permission set, each fed with the set as the save would send it (a delegated-administrator or external-member linkage the save's dry run already names is said once). The save and 恢复为应用默认 dialogs of an installed app's position show it too, fed with the position's adjustment as the save would leave it. A failed, refused or slow read says the list could not be computed; the save is never blocked.
