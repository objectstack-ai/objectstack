---
'@object-ui/app-shell': patch
'@object-ui/console': patch
'@object-ui/plugin-designer': patch
---

fix(ui): with two apps of one name, Publish and the Applications page act on the app you chose

Clause-②: yes (widening)
Metadata-protocol: none

Two packages may each ship an app of one name. PLACEHOLDER

`@object-ui/app-shell` also exports `appAddressSegment`, `appIdentityKey`, `isSameApp` and `sharesAppName`, the readings its own menus use for "which app is this": an app is its name and its package.
