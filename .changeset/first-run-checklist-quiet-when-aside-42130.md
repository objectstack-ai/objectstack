---
'@object-ui/console': patch
---

fix(console): the first-run checklist sends none of its reads on a full page load while it stands aside

Clause-②: no
Metadata-protocol: none

An administrator who hid the first-run checklist on this device, or whose checklist has every row done, no longer pays for its reads on every full page load. Before, the console still read the settings list, localization, mail and AI settings, members, invitations, the connected assistants and API keys, and the first-record activity after first paint, only to draw nothing in the sidebar or on Home.

- The console now remembers on the device, per organization, user and capability set, that the checklist stood aside (local storage key prefix `os:first-run-checklist-stood-aside`), and reads nothing until the administrator reopens it from the account menu's Initial setup item. Opening that item reads every row, and the dialog shows a loading line until the reading is in.
- A changed capability set reads again. A reopened checklist with a row no longer done brings the sidebar pill back.
- A device that holds only an earlier hide record reads once on its next load, then remembers.

Nothing to migrate.
