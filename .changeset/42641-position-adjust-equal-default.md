---
'@object-ui/app-shell': patch
---

fix(console): a position's adjust line no longer says "added" for a set the app default now grants

Clause-②: no
Metadata-protocol: none

On an app position that the organization adjusted, the Permission sets tab sums up the adjustment in one line ("Compared with the app default: added …; removed …"). A set the organization added that the app's default grants as well (after an app upgrade, for instance) now counts as no difference. The line leaves it out, and it no longer appears at all when nothing else differs. This matches 「对照应用默认」 and Upgrade Notices, which reads that cell as the same as the app default and offers to clean it up. A set added that the default does not grant still reads "added", and a removed set reads as before. No metadata changed. Nothing to migrate.
