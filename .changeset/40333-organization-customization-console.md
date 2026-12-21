---
'@object-ui/app-shell': patch
'@object-ui/i18n': patch
'@objectstack/platform-objects': patch
---

fix(console): Setup and Studio show the organization customization package 「组织定制」 the way the server serves it

Clause-②: no
Metadata-protocol: none

- **Package pickers judge `admittedTypes`.** Studio's package question (create, move of loose items, the object-view and report creates, Console's new app) offers a package that serves `admittedTypes` only for a type it takes, and lists it first there. The organization customization package is offered for a position or a permission set, first, and never for a view or a dashboard the server would refuse. A package that serves no `admittedTypes` is offered as before. The permission-set copy dialog puts it first among the packages it may land in. A Studio list for that package offers New only for a type it takes.
- **Setup's new position and new permission set land in it without asking.** Setup › 岗位 and Setup › 权限集 save a new position, a new permission set and a copied permission set into the organization customization package. When the package does not exist yet, Save first calls `POST /api/v1/packages/ensure-organization-customization`, then saves; it no longer asks which package. A refused ensure (403 for a caller who may not create it) is said in the dialog and nothing is saved.
- **The 平台固定 mark and the uninstall verdict.** Setup › 软件包 and Studio's package menu mark a package that is writable but neither `disableable` nor `uninstallable` as 平台固定 ("Platform-fixed"), with a line that says why. Delete is offered from the served `uninstallable` verdict, never from `writable`, and Studio greys Duplicate and Edit package info on a platform-fixed package, so none of them is offered on the organization customization package.
- **Its name in every locale.** `@objectstack/platform-objects` names the package in each of the eleven locale bundles (`packages.com.objectstack.organization-customization.name`): 组织定制 in zh-CN, "Organization customization" in English.

No metadata an author writes changes. Nothing to migrate.
