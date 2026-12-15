---
'@object-ui/app-shell': minor
'@object-ui/i18n': minor
'@object-ui/console': minor
---

fix(studio): a Chinese-speaking admin's first package reads in Chinese in Studio and Installed Apps

Clause-②: yes (widening)
Metadata-protocol: none

What an admin saw in a zh-Hans Console while building a first package, and what each place shows now:

- **Package type.** The New Package dialog's 类型 select and the Installed Apps detail panel showed the raw value (`app`). Every package type the spec declares now has a Chinese label (应用, 插件, 模块, …); English keeps the value.
- **Empty lists.** Studio lists read 「暂无 对象 条目」 and 「点击上方"新建"创建第一个 对象。」, with the spaces English puts around the type name. They read 「暂无对象」 and 「点击上方"新建"创建第一个对象。」 now.
- **No project packages.** Studio's lists and the metadata directory said "No project packages installed" in English in every language. The title and its explanation are translated now (two new Studio catalogue keys, en and zh).
- **Tab title.** Every Studio page's browser tab read only the product name. It reads `App Studio — ObjectOS` (`应用搭建 — ObjectOS` in Chinese) now, the shape Console pages use, and gives the previous title back when you leave Studio.

Nothing an author writes changes.
