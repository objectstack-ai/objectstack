---
'@object-ui/app-shell': patch
---

fix(console): ⌘K finds the recycle bin from a business app, and the unheld-positions line no longer covers a phone's list

Clause-②: no
Metadata-protocol: none

- Searching "Recycle bin" in the ⌘K palette of a business app used to offer a new record of that name. It now offers the recycle bin, opened on the object of the page on screen, for people who manage a recycle bin in Setup. Nobody else is offered it.
- On a phone, the line that says an app has positions nobody holds used to lie on the rows of the page that was open when it arrived. It now waits for the next page, where it stands above the content. Wider screens are unchanged.
