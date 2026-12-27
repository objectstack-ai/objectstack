---
'@object-ui/i18n': patch
'@object-ui/plugin-detail': patch
'@object-ui/components': patch
---

fix(i18n): Chinese messages set a Latin name off with a space, and only a Latin name

Clause-②: yes (widening)
Metadata-protocol: none

A Chinese message that names a thing now reads the way Chinese is typeset, whatever the name is: 「客户管理已启用」 for a Chinese name and 「HotCRM 已启用」 for a Latin one. Each side of a name is judged by the character at that edge, so 「CRM客户已启用」 has no space, and a message with two names gets each of them right. Traditional Chinese follows the same rule.

- **It holds for every Chinese message by itself.** Where a translation puts a name directly beside Chinese characters, the space comes from the name. Before, five messages named in a list had it. A space or a quotation mark written in the translation stays as written, and a plain number or a time such as 「5分钟前」 gets no space.
- **The organization, marketplace and developer pages** no longer have a stray space around a Chinese name in 25 more messages, such as 「确定要退出客户中心吗？」.
- **`@object-ui/i18n` exports `interpolateNames(template, values)`**, for code that gets a translated sentence first and fills the names in later. It spaces names as `t()` does in Chinese. It judges by the characters, not by the language, so it is meant for Chinese sentences: a name beside Japanese kanji would get a space too. The history of a record, the dialog for a record someone else changed, and the metadata viewer use it.

Nothing to migrate.
