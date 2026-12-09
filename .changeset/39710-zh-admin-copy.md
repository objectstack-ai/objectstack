---
"@object-ui/app-shell": patch
"@object-ui/i18n": patch
"@object-ui/console": patch
---

Clause-②: no
Metadata-protocol: none

Admin pages read in the admin's language in five more places (objectstack#39710):

- **Studio create forms** (page, view, hook, action): field names, help lines and select options now come from the Studio catalogue. Under zh-CN, Studio → 页面 → 新建 reads 对象 / 模式 / 类型, and the page type select names 「应用页」 rather than `app`. The page types share the edit form's names, and the view kinds share the view picker's.
- **Validation rule cards** name the rule's type as the Type picker does (「条件」, "Condition"). The raw type is kept on the badge's tooltip.
- **Form designer**: the bucket for fields placed in no section is named 「其他」 / "Other" everywhere, matching the record page. Before, the designer said "Ungrouped" while the record page said 其他.
- **Studio report list**: the dataset column names the dataset by its label in the reader's language, with the machine name on the tooltip. Every row of one list shares a single catalog read.
- **Setup settings, an environment-pinned value**: the lock badge's tooltip now says the platform administrator pinned the value, in every Console language. It no longer shows the server's English sentence naming the environment variable. A value locked by its row keeps the reason it was served with.
