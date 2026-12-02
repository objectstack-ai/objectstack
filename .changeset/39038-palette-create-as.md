---
'@object-ui/app-shell': patch
---

fix(app-shell): the ⌘K command palette offers "Create 'words' as OBJECT" only for the object of the page it was opened on, and only when the query finds nothing else

Clause-②: no
Metadata-protocol: none

The palette used to offer every typed query as a new record of each of the app's first three creatable objects, on any page and whatever the query found. In Setup, searching 邮件, 时区 or 审计 listed 「新建「邮件」为业务单元 / 共享规则 / 队列」.

- The "Create 'words' as OBJECT" row is now offered only for the object of the page the palette was opened on (its list, a named view or a record page), when the member may create one seeded with the words.
- It is not offered while the query finds an entry of its own: a navigation entry, a report, an app, a command or a "New OBJECT" entry. Words that name a page are a search for that page, not a record title.
- Off an object's page (an app's home, a dashboard, Setup's overview) no such row is offered. The "New OBJECT" entries, found by "new" or by an object's name, are unchanged.

Nothing to migrate.
