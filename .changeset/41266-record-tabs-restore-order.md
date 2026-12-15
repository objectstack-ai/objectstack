---
'@object-ui/app-shell': patch
---

fix(record-page): Configure tabs puts a restored tab where the record page draws it

Clause-②: no
Metadata-protocol: none

In the record page's design mode, restoring a hidden tab from the Hidden area of Configure tabs now places it right after the related tabs already shown, ahead of the Approvals and Activity tabs. That is where the record page draws it, so the editor and the page show the same order while you edit, after you save and when you reopen the editor.

Before, a restored tab was added after Approvals and Activity. On an installed app the saved tab list kept that order, so the reopened editor listed the tab after Activity while the page drew it before Activity. A restored attachments tab now also sits after the related tabs, where the page draws it. Moving, hiding and renaming a tab are unchanged.
