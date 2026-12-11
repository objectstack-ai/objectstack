---
"@object-ui/app-shell": patch
---

fix(setup): Setup → Packages lists packages as cards on a phone

Clause-②: no
Metadata-protocol: none

Below the 768 px app breakpoint, the list on Setup → Packages now shows each package as a card instead of a table that scrolled sideways and cut off the Source column. Each card shows the package name, then its version, status, source and update, each labelled with its column name, with the row's actions at the bottom. Module rows are indented under their app. The table is unchanged on wider screens.
