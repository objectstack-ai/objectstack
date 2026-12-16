---
'@objectstack/skills': patch
---

docs(skills): objectstack-ui's page-type table says `home`, `app` and `utility` are column pages, no longer three widths

Clause-②: no
Metadata-protocol: none

The table in `rules/pages.md` called `home` the widest region page, `app` a page at app width and `utility` a narrow one. Under ADR-0167 the three render alike, in one centred column 720px wide, or 960px when the page holds a table. The rows now say "Column page", and one sentence under the table gives the two widths. The file's token ceiling drops by one.
