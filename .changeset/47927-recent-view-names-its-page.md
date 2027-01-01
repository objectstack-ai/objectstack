---
'@object-ui/app-shell': patch
---

fix(console): a list view in Recent says which page it is on

Clause-②: no
Metadata-protocol: none

- An entry for a list view that is not its page's default reads as the page, then the view: "Sessions · All", "Notification Events · Recent". It read "All" or "Recent" alone, so two pages looked alike. A page's default view reads as the page alone.
- Both names come from the reader's language when the list is drawn, so entries recorded earlier change too.
