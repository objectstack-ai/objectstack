---
'@objectstack/spec': minor
---

docs(spec): `PageTypeSchema` says `utility`, `home` and `app` are column pages, no longer three widths (ADR-0167 D1, D2)

Clause-②: no
Metadata-protocol: semantic

The docblock of `PageTypeSchema` said the three region types "differ only in the content width the console gives them", `home` the widest and `utility` the narrowest. Under ADR-0167 they render alike: the page's title, its description and its regions sit in one centred column, 720px wide or 960px when the page holds a table, derived from the page's blocks. A `main` region declaring `width: 'full'` keeps the full width. A source page (`kind: 'html'` / `'react'`) composes its own layout and keeps the width cap its type had, so only there do the three types still differ in width. The prose now says so, and the renderer draws the page's `label` as its one `h1` in that column unless a titled `page:header` takes that place.

No key, value or shape changes, and every stored page still parses. What a `utility`, `home` or `app` page looks like changes in `@object-ui/components` and `@object-ui/app-shell`, whose changeset lists the pages that change without being edited.
