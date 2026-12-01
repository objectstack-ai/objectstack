---
'@object-ui/app-shell': patch
---

fix(app-shell): Studio's record page ‹ › under the "Loose" source filter no longer ask for the package list or wait on it

Clause-②: no
Metadata-protocol: none

The record page's ‹ › on an item opened from the Studio list filtered to "Loose" (`source=loose`) asked for the package list and waited for its answer before they were ready, though the Loose filter reads only whether a row names a package. They now ask for it, and wait on it, only under the two source values that read a row's package verdict ("modified and new", "system-shipped"). The order ‹ › walk is unchanged.
