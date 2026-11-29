---
'@object-ui/app-shell': patch
---

fix(app-shell): every door into a package's Studio opens its 概览 Overview

Clause-②: no
Metadata-protocol: none

Opening a package's Studio now lands on its 概览 Overview page from every door, the way the bare package address and Studio's own entry already did. The doors that still opened the object list now open the Overview: the command palette's (⌘K) package entries, an app's Design in Studio (the app header's bridge where the page is the app's root, a system page or an interface list with none chosen), the "Open in App Studio" of an app whose menu is empty, and in Setup → Packages the detail sheet's "Open in Studio", the landing after New Package and the customizations section's "Customize in Studio". The object list keeps its address, `/studio/<package>/data`, for anyone who wants it.
