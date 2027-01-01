---
'@object-ui/app-shell': patch
'@object-ui/console': patch
---

Letters typed on a page that is still loading stay in their field.

- In 19.1.0 an administrator who opened an app could lose the first letter: "Localization" typed into the command palette read "ocalization". The check for positions nobody holds caused it, in the palette and in a record form, also in an app where every position has a holder.
- Letters typed right after Ctrl+K or ⌘K, before the palette had the focus, were selected as the focus arrived, and the next letter replaced them. The caret now goes after them. 19.0.0 has this too.

Clause-②: no
Metadata-protocol: none
