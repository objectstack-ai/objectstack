---
'@object-ui/app-shell': patch
---

feat(studio): Access → permission sets get their own list and page in Studio

Clause-②: no
Metadata-protocol: none

In Studio, 访问 → 权限集 on a package now opens the package's own permission sets, in place of the generic metadata list and the older matrix.

- **List.** Each set shows its description, the package's positions that use it, whether it is suggested for everyone, a 高权限 tag, and 未发布 while a draft is pending. 新建权限集 creates a draft with a name, a description and a system name under the package's namespace.
- **Set page.** It reuses Setup's editor tabs (object permissions, system functions, record rules, app visibility). 「添加对象」 offers only objects the package may grant, and app visibility lists only the package's own apps. Two Studio tabs are added: 委派管理, the set's delegated-admin scope, and 使用情况, the package's positions that name the set.
- **建议给全体成员.** The set's install-time suggestion for everyone. It cannot be turned on while the set holds something members may not hold, and an edit that adds such a bit turns it off and says so. The runtime would withhold such a set from members anyway.
- **Drafts.** Saving writes a draft that the top bar's Publish publishes. A pending draft is shown with 放弃草稿. A save that another author got to first is not written over: the page says so and reads the set again. Leaving with unsaved edits asks first.
- **Read-only.** An installed package, a package declared in code, or a user who may not author sees the same pages with no write controls and one line saying why.
