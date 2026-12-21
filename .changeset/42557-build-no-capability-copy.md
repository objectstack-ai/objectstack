---
'@object-ui/i18n': patch
---

fix(i18n): the "can't build apps" refusal says the account lacks the right, and who to ask

Clause-②: no
Metadata-protocol: none

A user without the Manage Metadata permission who tries to build an app was told that building apps "isn't available in this system", in every language pack. That reads as the product not offering app building at all, so the user had no reason to ask anyone. `home.build.noCapability` now says their account doesn't have the right yet, names the Manage Metadata permission in each pack's existing term, and tells them to ask an administrator to grant it. The Simplified Chinese sentence now uses full-width punctuation (你的账号还没有构建应用的权限（需要「管理元数据」），请联系管理员开通。), and Traditional Chinese is regenerated from it.
