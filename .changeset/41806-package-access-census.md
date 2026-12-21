---
'@objectstack/runtime': patch
'@object-ui/app-shell': patch
'@object-ui/i18n': patch
---

feat(security): disabling or deleting an app's customization package first lists the access adjustments that stop applying

Clause-②: yes — a new public read door widens the public surface
Metadata-protocol: none

- **New read door `GET /api/v1/security/package-access-census?package=ID`.** For an app's paired `.custom` package it lists each access adjustment in force with its direction against the app as installed: a `tightening` stops applying and that access returns to the app default; a `widening` is taken back. It counts the other adjustments and the custom fields the pair adds, and says `packageDisabled` for a pair that is already disabled. For an app, and for a pair about its app, it lists every place outside them that names one of the app's permission sets (another pair's position adjustment, a customer position): once the app is uninstalled they grant nothing. Read-only; refused without `manage_metadata`.
- **The Disable and Delete confirmations show it** (Setup → Packages and Studio's package menu share them): each tightening and each object whose default visibility returns to the app's is named, widenings are counted, Delete names the outside references, and the confirm is armed only once the administrator ticks that they understand the tightenings stop applying. While the read runs, or if it fails, a line says so. Copy in English and Chinese.
