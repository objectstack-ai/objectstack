---
'@object-ui/app-shell': patch
'@object-ui/i18n': patch
---

fix(console): Setup → Datasources draws the console page header; zh 「为 null」 filter chips read 「无值」

Clause-②: no
Metadata-protocol: none

Setup → Datasources now draws the same page header as every other Setup page: the title with its description under it, refresh as the header's icon button, New datasource on the right, and the shell's help button at the end. It used to be a hand-made heading with its own Refresh button and no help button.

In Simplified and Traditional Chinese the "is empty" and "is not empty" filter operators read 「无值 / 有值」 (「無值 / 有值」) instead of the developer wording 「为 null / 不为 null」, on the filter panel and on the chips under a list's view bar (for example Sessions' 「撤销时间：无值」). No prop or metadata changed. Nothing to migrate.
