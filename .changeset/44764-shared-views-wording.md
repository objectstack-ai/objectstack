---
"@object-ui/i18n": patch
"@object-ui/plugin-view": patch
---

fix(ui): Manage views says that it manages the shared views

Clause-②: no
Metadata-protocol: none

The Manage views dialog said that it reorders, renames, pins or deletes every view of the object, while it leaves a person's own views out on purpose, so a view just saved looked lost. In every language the dialog now speaks of the shared views, and says that your own views are renamed and deleted in the view switcher, under "My views". The entry "Manage all views…" in the menu of a `ViewTabBar` tab reads "Manage shared views…". What the dialog lists is unchanged.
