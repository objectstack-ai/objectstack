---
'@objectstack/lint': patch
---

fix(lint): the CSS properties that say where a printed sheet may end are no longer reported as a typo

Clause-②: no
Metadata-protocol: none

`breakInside`, `breakBefore`, `breakAfter`, `orphans` and `widows` inside `responsiveStyles` were reported as `style-unknown-css-property`, although the console applies them. A page with `print` that keeps one block on one sheet with `responsiveStyles: { large: { breakInside: 'avoid' } }` therefore failed `os lint --strict`. The rule now knows the five properties; a misspelt one is still reported.
