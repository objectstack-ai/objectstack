---
'@object-ui/app-shell': patch
---

fix(ui): on a phone, a notice above the page no longer pushes Cancel and Save below the screen

Clause-②: no
Metadata-protocol: none

On a window narrower than 1024 px, an app page now takes the height left under the notices above it (positions nobody holds yet, draft preview, unpublished app, notification banners), as it already did on wider windows. Before, the page kept the whole window's height, so its end started below the screen by the notice's height: Cancel and Save of a record being edited on a phone, or a list's record count.
