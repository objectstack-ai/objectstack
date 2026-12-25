---
'@object-ui/app-shell': patch
'@object-ui/i18n': patch
---

fix(console): Setup's Work Queues, Assignment Rules and Sharing Rules say what installed apps have in force

Clause-②: yes (widening)
Metadata-protocol: none

The three lists hold the organization's own records, so they could read empty while an installed app's queue and rules were routing and sharing records. A line above each list now says how many items of that kind installed apps have in force, and links to Studio's list of them. An administrator who cannot open Studio sees the line without the link.

A disabled app's items, an item declared `active: false` and an item switched off are not counted. Without such items the pages are unchanged, and no number is shown while the count is being read or when it cannot be read.
