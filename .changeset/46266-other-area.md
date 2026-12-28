---
'@object-ui/app-shell': patch
'@object-ui/i18n': patch
---

fix(app-shell): an app with areas shows the menu entries other packages add

Clause-②: yes (widening)
Metadata-protocol: none

Entries a package contributes with `navigationContributions` fold into an app's top-level `navigation`, and an app with `areas` drew its areas only, so those entries were in no menu.

- An app with areas now offers one more area at the end, **Other**, with what its top-level `navigation` holds, by the same rules of visibility. If a person may open none of it, they see no such area.
- An app with areas opens on the first entry of its areas. Its top-level `navigation` comes after them; it came first before.

An app that declares both `areas` and a `navigation` of its own shows that `navigation` under Other too. To keep it out of the menu, remove it from the app. An app without areas is unchanged. The language packs have a new key, `sidebar.otherArea`.
