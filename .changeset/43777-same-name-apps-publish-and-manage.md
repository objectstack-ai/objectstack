---
'@object-ui/app-shell': patch
'@object-ui/console': patch
'@object-ui/plugin-designer': patch
---

fix(ui): with two apps of one name, Publish and the Applications page act on the app you chose

Clause-②: yes (widening)
Metadata-protocol: none

Two packages may each ship an app of one name. The console's menus already tell the two apart; these places now do too:

- **Publish** in the bar of an unpublished app names the open app's package. Before, the server refused the request, because the name alone did not say which app it was for, so neither app could be published from the bar.
- **Setup → Applications**: ticking a card, its delete confirmation and the bulk Enable and Disable now belong to that card's app. Before, ticking one ticked both, and the bulk action changed only the app listed last, which could be the one you did not choose. Set as default takes the default away from the other app of the same name, so two apps are no longer both the default.
- **Edit** on a card opens and saves that card's app. The link carries `?package=` when the name is shared. Before, both cards opened the app listed first.

An app whose name no other app has behaves as before, its requests and links included.

`@object-ui/app-shell` also exports `appAddressSegment`, `appIdentityKey`, `isSameApp` and `sharesAppName`, the readings its own menus use for "which app is this": an app is its name and its package.
