---
'@objectstack/spec': patch
'@objectstack/platform-objects': patch
'@object-ui/app-shell': patch
'@object-ui/i18n': patch
---

fix(studio): the agent and page forms read in the reader's own words

Clause-②: no
Metadata-protocol: none

- The New AI Agent form asks for the display name first and suggests the identifier from it, in pinyin for a Chinese name, until the identifier is edited by hand.
- The agent's Background trigger section names its two rows and its three events, in all eleven languages. They showed the property keys and `create` / `update` / `write`.
- In Chinese, the agent a builder defines is called 智能体 (zh-CN) and 智慧體 (zh-Hant) throughout the forms, not 代理. 「AI 员工」 stays the name of the list an administrator manages.
- The page form's list-page section reads 界面 / 介面 in Chinese, its visualizations read 表格 / 看板 / 日历, and no language compares the page with another product.
