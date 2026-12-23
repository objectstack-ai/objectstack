---
'@object-ui/app-shell': patch
'@object-ui/i18n': patch
---

fix(console): clearing an app's sample data on a hosted environment says which sample records stayed

Clause-②: no
Metadata-protocol: none

A hosted environment keeps the sample records that records people added depend on, and its answer says how many. The app's page in the marketplace ignored that number. It said only how many records were removed, or "No sample records found to purge." when all of them stayed, and it switched off "Purge sample data" although sample records were still there.

The page now also says how many sample records stay and why, and "Purge sample data" stays available while any do. This is what the page already did for an app installed on the system itself.

The question asked before a hosted purge no longer warns that added records can be deleted. It says, in every console language, that the records you added are kept, and so are the sample records they belong to. An environment that does not send the number is answered as before. Nothing to migrate.
