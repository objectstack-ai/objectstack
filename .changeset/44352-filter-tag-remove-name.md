---
'@object-ui/app-shell': patch
---

fix(app-shell): a screen reader hears the field's own name on the button that removes a filter

Clause-②: no
Metadata-protocol: none

A list opened with a filter in its address shows that filter as a tag, and the tag has a button that removes it. A screen reader now reads that button with the same field name the tag shows, such as "Remove filter Status" or「移除筛选 状态」. Before, it read the field's internal name in every language, such as "Remove filter f_checkboxes". Nothing changes on the screen.
