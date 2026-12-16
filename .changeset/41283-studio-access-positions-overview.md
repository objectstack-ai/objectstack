---
'@object-ui/app-shell': patch
'@object-ui/i18n': patch
---

feat(studio): Access → 访问总览 and 岗位 get their own pages in Studio

Clause-②: yes
Metadata-protocol: none

In Studio, a package's 访问 group now reads 访问总览 / 权限集 / 岗位, each listing only the open package's own items.

- **访问总览 (new menu row, first in 访问).** One row per object in the package.
  - 谁能用 lists the package's positions whose holders may read the object. This comes from the server's access overview, the same computation as each position's 能做什么 tab. Each chip opens that position's 能做什么.
  - 建议给全体成员 appears when a set the package suggests reads the object. 仅管理员 appears when neither applies.
  - 默认谁能看到记录 shows the object's declared default. 修改 opens the package's record-sharing page on that object, which saves a draft.
  - An object that is not published yet says so.
  - New i18n key: `engine.studio.menu.accessOverview`.
- **岗位.**
  - The list shows each position's default permission sets and whether it may be delegated. 新建岗位 creates a draft.
  - The position page has two tabs. 定义 edits the name, description, 允许代理 and default sets, and the set picker offers only sets the position does not name yet. 能做什么 shows the server's per-object answer for the position's own sets.
  - There is no members tab. Who holds a position is each company's own data, managed in Setup.
- Saves are drafts published by the top bar's Publish, as on the permission-set pages. Installed packages, packages declared in code, and users who may not author see the pages read-only.
