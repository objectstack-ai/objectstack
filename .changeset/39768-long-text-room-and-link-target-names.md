---
'@object-ui/fields': patch
'@object-ui/app-shell': patch
---

fix(ui): long text no longer runs under the full-screen button, and a menu link's target reads as words

Clause-②: no
Metadata-protocol: none

- In a form that offers the full-screen editor, a line that fills a long text box or an HTML box stops before the full-screen button and before the character counter. It ran under both, on the right, and on the left in Arabic.
- In Studio, the Target of a menu link is offered as Same tab or New tab, or in Chinese, instead of `_self` or `_blank`. What is stored does not change.
