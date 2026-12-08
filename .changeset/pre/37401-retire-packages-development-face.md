---
'@object-ui/app-shell': patch
---

fix(app-shell): the Packages page's development face is retired; its old address opens Setup → Packages or the package in Studio

Clause-②: no
Metadata-protocol: none

Who sees it: an author or administrator who opens the Packages page from the Studio app's 「Package management」 item, a bookmark, or an old `…/metadata/package` address.

- **Before:** that address drew a second Packages page, the "development face", with its own Edit, Publish, Revert, Export, Duplicate, Publish N changes and Discard changes buttons. Every one of them already had a home in Studio or in Setup → Packages, and two copies of each action had started to behave differently.
- **Now:** the address opens a working page in one step. A holder of Setup → Packages (`setup.access` + `manage_platform_settings`) lands on Setup → Packages, on the package and with the Source filter the address named; anyone else lands on that package's 概览 Overview in Studio, or on Studio's entry when the address names no package. Setup → Packages and its `?source=marketplace` address are unchanged.
- Where each action is now: Edit package info and Duplicate in Studio's 「⋯」 package menu; Export and Revert to last publish in Studio's 概览 header and Publish history tab; publishing and discarding pending changes in Studio's top bar Publish and 概览's Pending tab; Import, New Package, View info, Enable, Disable and Delete in Setup → Packages.
- The development face's whole-package Publish button is gone with no replacement: on a Studio-authored package it published nothing (no publish history entry, no revert point). Studio's Publish is the publish.
- Setup → Packages no longer lists the platform's own packages, as before; the development face's switch that showed them, and its ID and Scope columns, are gone. A package's Scope still shows in its detail sheet.

No translation key is removed. The keys only the development face read stay in every locale pack (released keys are removed through the narrowing route, never here): `engine.packages.description`, `engine.packages.showPlatform`, `engine.packages.source.showAll`, and under `engine.packages.detail.`: `browseMetadata`, `discardChanges`, `discardDescription`, `discardDraftsOk`, `discardDraftsPartial`, `discardTitle`, `discarding`, `duplicate`, `edit`, `exporting`, `nothingToPublish`, `pendingChanges`, `pendingHint`, `publish`, `publishApp`, `publishBlocked`, `publishDraftsOk`, `publishDraftsPartial`, `publishDraftsRolledBack`, `published`, `publishing`.
