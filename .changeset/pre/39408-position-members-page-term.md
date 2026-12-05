---
'@object-ui/i18n': patch
'@object-ui/app-shell': patch
---

fix(console): the Setup page behind 岗位成员 uses the navigation's term

Clause-②: no
Metadata-protocol: none

In Chinese, the Setup navigation names the entry for a position's people 岗位成员, and keeps the older term 岗位持有人 only as a search keyword. The page it opened still used the older term: its title, subtitle and prompt, and the holder list's title, Add button, empty state, Remove confirmation and read-failure line. They now use 岗位成员, so the page carries the name of the entry that opens it. The Traditional Chinese page frame, generated from the Simplified Chinese strings, follows (崗位成員). English copy is unchanged.
