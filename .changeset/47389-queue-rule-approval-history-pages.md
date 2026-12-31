---
'@object-ui/data-objectstack': patch
'@object-ui/fields': patch
'@object-ui/plugin-detail': patch
'@object-ui/types': patch
'@objectstack/platform-objects': patch
'@objectstack/plugin-approvals': patch
---

fix(setup): the queue, assignment rule and approval history pages name things the way a person reads them

Clause-②: no
Metadata-protocol: none

- A queue's record page lists its members by name. It showed the stored id of a position or a person, where the member list page showed the name. Every related list now hands its cells the row they stand in, as the grid does.
- The object picker of an assignment rule lists the apps' own objects first and the platform's after them. `DataSource.getObjects()` answers `isSystem: true` for an object the registry marks as the platform's.
- Setup's menu entry for `sys_approval_action` and the page it opens carry one name in every language: Approval History, where the menu said Action History and the page Approval Actions.
- **Acting As** (`sys_approval_action.acted_as_label`) is empty when a person acted for themselves. It repeated the person's own name on every such decision. It still names a slot that is not the person's own, such as a position, and `acted_as` is unchanged. Rows written before this release keep the name they hold: an approval history is not rewritten.
