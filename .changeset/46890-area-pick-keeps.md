---
"@object-ui/app-shell": patch
---

fix(app-shell): an area picked right after opening an app opens, and is no longer dropped

Clause-②: no
Metadata-protocol: none

An app that is opened at its root moves on to its landing page. A person who picked another area of the app menu at that moment lost the pick when the page last open there was a record: the menu closed and the landing page stayed. The app menu took the app's own redirect for a page the person went to. Now the area opens. A link, Back or Forward pressed while the record is being checked still keeps the person where they went, and the newest pick still wins.
