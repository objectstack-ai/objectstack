---
'@objectstack/plugin-sharing': patch
'@object-ui/i18n': patch
---

fix(i18n): Setup pages carry their menu entry's name in Simplified and Traditional Chinese

Clause-②: no
Metadata-protocol: none

Who sees it: an administrator using Setup in Simplified or Traditional Chinese.

- **共享明细 / 共用明細** opens the record-sharing list, which is now titled 共享明细 / 共用明細 (it read 记录共享 / 記錄共用); the 新建 button and the object's singular name follow.
- **权限集授权 / 權限集授權** opens a page now headed 权限集授权 / 權限集授權 (it read 权限集分配 / 權限集分配).
- The Simplified Chinese 岗位成员 page already matched its menu. In Traditional Chinese that page is still headed 崗位成員 under the menu entry 職位成員: the Traditional pack is generated from the Simplified one, and this change does not alter the conversion.
- English and the other locales are unchanged.
