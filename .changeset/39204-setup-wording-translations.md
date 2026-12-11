---
'@objectstack/platform-objects': patch
'@objectstack/plugin-sharing': patch
'@objectstack/plugin-security': patch
'@objectstack/mcp': patch
'@objectstack/cloud-connection': patch
'@objectstack/setup': patch
'@objectstack/service-settings': patch
---

fix(setup): first-run Setup wording — purpose empty states, the regrouped menu names, one page title

Clause-②: no
Metadata-protocol: none

Setup reads more plainly to a first-time administrator:

- Business Units, Work Queues, Queue Members and Assignment Rules say what they are for when they are empty, in all 11 locales, instead of the generic "no data yet".
- Teams opens on the All view, not on a view sorted by the organization id.
- The API key's organization column reads Organization (所属组织) instead of Active Organization (当前组织): the organization is fixed when the key is created.
- In Chinese the unit field 量纲 reads 计量类别.
- Cloud Connection and Connect an AI Assistant no longer show their name twice. The pages carry a `description` instead of a `page:header` that repeated the page label; the console's page header draws the label and the description. The translation key for that line is now `pages.<page>.description` (it was `pages.<page>.subtitle`).
- The settings hub's Branding card reads 品牌外观 in Chinese, as its menu entry does.
- The Setup menu takes the names from the navigation regrouping. English: Position Members, Permission Set Grants, Sharing Details and Work Queues, with the former names kept as search words. The Work Queues and Sharing Details pages are headed by the same names. Chinese: 应用市场, 品牌外观 and 审批委派.
- The retired Approvals Inbox entry's translation keys are removed from every locale, and the id is recorded among the removed Setup entries.

The Setup manual pages name the menu by the new labels.

Nothing to migrate. An app that searched the menu for a former name still finds the entry.
