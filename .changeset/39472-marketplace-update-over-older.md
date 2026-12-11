---
"@object-ui/app-shell": patch
"@object-ui/i18n": patch
---

Clause-②: no
Metadata-protocol: none

The marketplace package page names an install over an older version as the update it is.

When this runtime holds a loaded install of a package at a version older than the catalog's latest, the page's button now reads "Update → v<latest>" instead of "Reinstall", and its confirm is titled as the update, opens with a line naming both versions ("Updating installs v<latest> over the installed v<installed>…", new key `marketplace.install.preview.updateIntro` in all eleven packs) and its action reads "Update". An install at the latest version, one that was not loaded (the repair), and a version that does not compare keep Reinstall as before. The confirm's sentence on kept customizations now says "installing over it" rather than "reinstalling", so it reads true for an update as well as a reinstall.
