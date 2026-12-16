---
'@objectstack/platform-objects': patch
'@objectstack/setup': patch
'@object-ui/i18n': patch
---

fix(setup): the Chinese name of Setup's Access & Sharing group reads 访问与共享 (zh-Hant 訪問與共享)

Clause-②: no
Metadata-protocol: none

The Setup navigation group that holds Access Overview, Positions, Permission Sets, Sharing Rules and Sharing Details was named 权限与共享 in Simplified Chinese and 權限與共用 in Traditional Chinese, while the approved phase-1 design and the 访问总览 page inside it say 访问与共享. Both bundles now read 访问与共享 / 訪問與共享. Every Chinese path that names the group follows: App Studio's access refusal (系统设置 → 访问与共享 → 权限集, and its zh-Hant form) and the Setup app's access and go-live guides. A note elsewhere in this release that writes 系统设置 → 权限与共享 → 权限集 means the same entry under its new group name. Other languages are unchanged.
