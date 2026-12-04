---
'@object-ui/app-shell': patch
---

fix(marketplace): the install confirm no longer lists a package's own objects as existing objects it changes

Clause-②: no
Metadata-protocol: none

Who sees it: an administrator installing a marketplace package whose modules extend each other's objects (HotCRM, for example). The install confirm's "changes existing objects" section listed every extension target the catalog reported, including objects the same package creates, so a first install read as if it would alter data the environment already holds. The section now leaves out every target the package itself defines, read from the package manifest the page already loads; on a fresh install of such a package it no longer appears. A package that extends a platform object, or another installed package's object, still shows it, and the platform-object acknowledgment is asked only for what remains. If the manifest cannot be read, the catalog's list is shown as before.
