---
'@objectstack/platform-objects': patch
---

fix(platform-objects): `sys_user.ban_reason` declares the 500 characters the suspend door admits

Clause-②: no
Metadata-protocol: none

`POST /api/v1/auth/service-account/suspend` accepts a reason of up to 500 characters, while the field it writes declared `maxLength: 255`. The field now declares 500. What the door accepts and what is stored do not change: the column is text without a length limit, so a reason of 256 to 500 characters was already stored whole. There is no database migration.
