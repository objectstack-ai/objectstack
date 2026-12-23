---
'@object-ui/app-shell': patch
---

fix(console): a Save on a metadata item's page that the publish refuses no longer shows a "Saved" toast

Clause-②: no
Metadata-protocol: none

A Save on a metadata item's page writes the item's draft, then publishes it. When the draft's answer carried authoring advisories, the console toasted them as "Saved — the authoring check raised N advisory finding(s)" before the publish had answered, so a refused publish showed "Saved" beside its own refusal.

The page now holds those advisories until the publish answers. If the publish lands, each finding is told once, under "Published — …". If it is refused, only the refusal is shown.
