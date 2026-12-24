---
'@object-ui/app-shell': patch
'@object-ui/auth': patch
'@object-ui/components': patch
'@object-ui/console': patch
'@object-ui/fields': patch
'@object-ui/layout': patch
'@object-ui/plugin-designer': patch
'@object-ui/plugin-detail': patch
'@object-ui/runner': patch
---

fix(ui): in Arabic, the controls inside an input box stand at the end of the text

Clause-②: no
Metadata-protocol: none

In the Arabic console:

- The full-screen button and the character counter of a long text stand on the left of the box, where the text ends. They lay over the first letters.
- The eye of a password, the percent sign and the buttons of a date or time stand on the left too. They stood on the right, before the text.
- The sign of a currency and the magnifier of a search box stand on the right, where the reading begins, with room for them. They stood at the far end.

A left-to-right console looks the same as before.
