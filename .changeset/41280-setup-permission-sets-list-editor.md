---
'@objectstack/spec': patch
'@objectstack/core': patch
'@objectstack/plugin-security': patch
'@objectstack/rest': patch
'@objectstack/client': patch
'@objectstack/runtime': patch
'@object-ui/app-shell': patch
'@object-ui/i18n': patch
'@object-ui/data-objectstack': patch
---

feat(setup): permission sets get their own list and editor in Setup

Clause-②: yes (widening)
Metadata-protocol: none

Setup → 访问 → 权限集 now opens a searchable list and a page for each set, in place of the generic list and Studio's matrix.

- **List.** Each set shows its source, the positions that use it, how many people it reaches and how many hold it as a personal exception. Sets that hold system functions, view all or modify all, delete, transfer or export carry a 高权限 tag.
- **Set page.** It has tabs for object permissions (with record scopes and per-field limits), system functions, record access rules, app visibility and usage. An app's set is read-only and offers 新建相似, which saves an editable copy in the app's customization package (`<app>.custom`), where Studio's 另存为新权限集 puts it too. Your own sets are edited in place. One save bar covers every tab, says how many people the change reaches at once, and asks before you leave with unsaved changes.
- **High-privilege guard.** A set that 全体成员 or 访客 holds cannot be saved with something that audience may not have, and the bar says what to remove. Before, such a save went through and the runtime dropped the forbidden part with only a server warning.
- **Server.** `GET /meta/permission?include=usage` adds `_usedByPositions`, `_holderCount` and `_directHolderCount` to each set. The positions and people are counted where the authorization resolver counts them, and the counts are `null` for a caller who may not read who holds what. `ISecurityService.describePermissionSetUsage` is a new optional member. `@objectstack/spec/security` adds `highPrivilegeBitOf`, `anchorForbiddenBitOf` and `describeAnchorBit`, which return which bit made a set high privilege. The existing `describe…` functions still return the same English sentences.
- **Clone door.** `POST /security/permission-sets/:name/clone` accepts an optional `description` for the copy. An empty string leaves the copy with none.

Studio's copy flow (objectstack#41215):

- 另存为新权限集 asks for a description, so a copy no longer carries the source's description untranslated.
- The menu count now includes the items the customization package adds.
- An open customization package is named after its app, for example 「入门应用（定制）」.
- The lock and copy hints are rewritten for admins, without ADR numbers, HTTP statuses or key names.
