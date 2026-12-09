---
'@object-ui/components': patch
---

fix(components): a `?tab=` deep link to a conditional record-page tab opens that tab once it becomes visible

Clause-②: no
Metadata-protocol: none

Who sees it: anyone who opens a record page through a link that names a tab with a visibility condition (for example a tab only an owner sees).

- **Before:** while the tab's condition was still loading, the page fell back to the first tab and stayed there after the tab appeared.
- **Now:** the requested tab is held until it appears and is then selected, unless the user has already picked a tab. A tab that never appears still falls back to the first tab, and an active tab that is hidden still falls back as before.
