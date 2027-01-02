---
'@object-ui/app-shell': patch
'@object-ui/i18n': patch
---

fix(marketplace): an app with only pre-releases can be installed from its page

Clause-②: no
Metadata-protocol: none

- The marketplace lists an app whose versions are all pre-releases, and its Install button always failed: the page named no version, and an install without one asks for the latest release. The page now offers the newest pre-release, says that it is one, and names it in the install. The list of what the install adds and the check before it are of that version too.
- The marketplace list shows that version, a pre-release mark and its languages.
- An app that has a release is shown and installed as before, also when a newer pre-release exists.
