---
"@object-ui/app-shell": patch
---

On a phone, a metadata item page draws its preview above its properties. Below 768 px the two sat side by side, so at 390 px the preview was about 200 px wide and its buttons ran out of their cards. They now stack at the window's full width, the page scrolls when it is too short for both, and unsaved edits, the focused field and the selected tab survive a change of width. From 768 px up the page looks as before. On a datasource's Tables tab, a table wider than its card now scrolls sideways instead of being cut off, so each row's Import button can be reached on a phone.

Clause-②: no
Metadata-protocol: none
