---
'@object-ui/app-shell': patch
---

fix(console): a permission set's change log reads the same after an app upgrade

Clause-②: no
Metadata-protocol: none

The change log of an adjusted permission set (Setup → Permission sets → an app's set) worked out part of each entry from the version of the app installed now. After an app upgrade an old entry could lose the cells it named, or show a change in a direction that never happened. An entry now says only what the stored versions say.

- A cell the save changed for the first time still shows both values when it is an object permission or a system function. For a record scope, a field or an app's visibility the earlier value was never stored, so the entry shows the value that was set.
- A single cell put back to the app's value reads "→ app default". It no longer shows the app's value of today, nor "Gives more".

Entries saved before this release are corrected too, because the stored versions were always right. Nothing to migrate.
