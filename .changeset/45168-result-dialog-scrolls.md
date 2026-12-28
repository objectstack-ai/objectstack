---
'@object-ui/app-shell': patch
---

fix(ui): the button of an action's result dialog stays on the screen, however long the answer is

The dialog that shows what an action answered had no height limit. An answer with two or more tables, or any other long one, pushed the title and the button off the screen, and the only way out was to load the page again. The dialog is now at most 90% of the screen tall: the title and the button stay in place, and everything between them scrolls as one region, which the keyboard can scroll too.

Clause-②: no
Metadata-protocol: none
