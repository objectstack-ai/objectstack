---
'@object-ui/app-shell': patch
'@object-ui/i18n': patch
---

fix(studio): more choices show their names, and a sort row's headers follow the page's language

Clause-②: no
Metadata-protocol: none

- Studio showed the stored value for a page's template (`header-sidebar-main`), for where an action opens (`new-tab`), and for a list's row height and row selection. Each now shows a name, in English and in Chinese. The stored values are unchanged.
- On a Chinese page, the sort table of a joined report's block had the headers "Sort By" and "Direction" in English. They are Chinese now.
