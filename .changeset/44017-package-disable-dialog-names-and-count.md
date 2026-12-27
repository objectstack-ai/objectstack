---
'@object-ui/app-shell': patch
'@object-ui/i18n': patch
---

fix(app-shell): the package Disable and Delete confirmations name access items in the reader's language and count people who hold a set through an adjusted position

Clause-②: no
Metadata-protocol: none

Installed apps → a package → 禁用 / 删除软件包:

- **Names in the reader's language.** The list of access adjustments that stop applying named objects, fields, permission sets and positions by their declared labels, such as 「CRM Sales User：Account · 导出关闭」, while every other Setup page says CRM 销售用户 and 客户. The dialogs now say each name as the served lists say it for the reader. A name those lists do not hold keeps the label the census gives.
- **The holder count includes adjusted positions.** 「…0 人将失去这些访问权限」 left out people who hold one of the package's permission sets through a position the organization adjusted to add it. Those people are now counted. An added entry that names another package's set of the same name is not.
- **One word for disabling.** The Chinese disable confirmation now says 禁用 throughout, as its title and button do, where some lines said 停用.
- **Delete says what is true.** 「删除的调整不会再回来，除非事先导出了这个软件包」 / "unless you exported the package first" is now 「删除后，这些调整无法恢复。」 / "Deleted adjustments cannot be restored.": an export does not bring them back.
