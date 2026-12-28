---
'@object-ui/app-shell': patch
---

fix(ui): while an app is in Design mode, Revoke on a person's record and the pages for settings, apps, your profile, the marketplace, data sources and developer tools write nothing

Clause-②: no
Metadata-protocol: none

An administrator in Design mode who pressed Revoke on a person's record page really withdrew that assistant's access. The console's own pages inside an app also saved for real there: a group of system settings, app management, creating or editing an app, your profile, installing from the marketplace, data sources, the API console, running a flow and generating an API key. In Design mode Revoke now says that records can't be changed there, and those pages are shown under the sentence that component pages already show and cannot be pressed. A block of a record page that writes through the console's data source is refused the same way, as a block of an app's page already was.

Outside Design mode everything works as before. The settings overview and the audit log save nothing and stay usable in the mode.
