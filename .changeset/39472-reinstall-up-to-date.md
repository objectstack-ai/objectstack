---
"@object-ui/app-shell": patch
"@object-ui/i18n": patch
---

Clause-②: no
Metadata-protocol: none

The marketplace package page no longer offers Reinstall as the main button when this runtime already holds the latest version. It says "Up to date" (「已是最新版本」) instead, and Reinstall is in the "More install options" menu. A package that did not load, or is on an older version, keeps Reinstall as its button.

The confirm in front of a reinstall or an update now says that this environment's customizations of the package are kept: reinstalling replaces only the package's own metadata, and the changes saved in its customization package stay as they are.
