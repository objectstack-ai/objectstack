---
"@object-ui/app-shell": patch
"@object-ui/i18n": patch
---

fix(setup): a position's page says when one of its permission sets grants nothing

Clause-②: no
Metadata-protocol: none

An organization's adjustment of an app's permission set can stop fitting the app, for example after an upgrade. The set then grants nothing until the adjustment is deleted or repaired. The set's own page and Upgrade Notices said so, but the pages of the positions that use the set listed it as if it were in force.

- **Setup → Access & Sharing → Positions → a position → Permission sets** now marks such a set as not in force, says why, and links to the set's page, where it can be repaired.
- The one-line summary and the "View" preview of an adjusted set now show what the set grants with your organization's adjustment, not what the app ships.

What anyone is granted does not change. Nothing to migrate.
