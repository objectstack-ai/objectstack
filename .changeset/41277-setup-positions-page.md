---
'@object-ui/app-shell': patch
---

feat(app-shell): Setup has its own positions list and a page for each position

Clause-②: no
Metadata-protocol: none

Setup → Positions and permissions → Positions used to show the generic metadata list, and opening a position left Setup for Studio. It is now Setup's own page:

- **The list.** Every position in one searchable table: 全体成员 and 访客 first, then the positions apps ship, the organization's own and the platform's. Each row shows where the position comes from, how many people hold it, and the permission sets it uses. The search reads names, apps and permission sets, so there is no package switcher. The people count is the server's own count: each person counted once, expired assignments left out. When the server does not give a count, the row shows "—" instead of 0.
- **A position's page.** A frame of tabs, each at its own address: 权限集, 成员 and 能做什么. 成员 shows the existing holder list for now, and 能做什么 is a placeholder.
- **Permission sets on a position.** An app's position is read-only: it has no 移除 or 添加权限集, and it cannot be edited or deleted. A position the organization owns can add and remove sets, be edited and be deleted.
- **全体成员.** An app's suggestion to give a set to everyone is accepted or declined right on 全体成员's page, and the decision is stored on the suggestion record. An accepted set can be removed again. Declined suggestions sit in a folded section where each can be reconsidered.
- **Without the authoring capability.** An admin can see the same pages, with every write control absent and one line saying they can view but not change.

A save the server refuses shows the server's reason, and an edit that loses a race with another person's says so and reads the position again. An edit changes the position as its author wrote it, so a translated name or description is never saved as the definition. When a change to the position is waiting to be published (left in Studio, or by the assistant), Setup does not add or remove sets, edit or delete it: it says that a change is pending and is published or discarded under Studio → Changes, and nothing is written, so that change is never published unseen; one this admin may not read is not written over either, and neither is one Setup cannot tell from none because reading it failed. Studio's item editor does the same when it opens an item: when the draft read fails and the server does not say whether a draft is pending, it opens nothing to edit and says the load failed. A permission set the server does not give holders now, because the set or the position is switched off, is marked not in force. A new position cannot take the system name `new`, which is the address of the create form. Studio's position pages are unchanged. One address changes: a position's history address under Setup (`…/position/NAME/history`) used to open Studio's history of that position, and now opens the position's page on Setup (its first tab), so a bookmark to it lands there. The words are in Chinese and English.
