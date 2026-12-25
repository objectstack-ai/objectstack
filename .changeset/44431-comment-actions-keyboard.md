---
'@object-ui/plugin-detail': patch
---

fix(plugin-detail): Edit on a comment puts the caret in the edit box, and the menu key opens a comment's actions every time

Clause-②: no
Metadata-protocol: none

In the comments panel of a wide window, More then Edit opened the edit box and left the focus on More, so what the person typed went nowhere until they clicked the box. The edit box now has the focus, with the caret at the end of the comment.

On the comments page of a phone-width window, the keyboard's menu key (Shift+F10) and a right click opened a comment's actions once and then not again. They open every time now, and a click that follows them is no longer dropped.
