---
'@object-ui/components': patch
'@object-ui/app-shell': patch
---

fix(console): a list page draws one "more" menu, not two

Clause-②: yes (widening: `@object-ui/components` exports `ActionBarHostMenuContext`)
Metadata-protocol: none

A list page with toolbar actions used to draw two overflow menus side by side: the toolbar's ⋯ for the actions that did not fit (or were placed in its menu), and the page's own ⋮ for Object settings, the object's description, Import / Export and Add to favorites. An administrator had to look in both.

- `@object-ui/components`: `action:bar` reads a new `ActionBarHostMenuContext`. A host puts its own menu entries there and the bar draws them at the end of its one overflow menu, behind a separator. With host entries the bar draws its menu even when none of its own actions land there, and still draws it when its `visible` gate hides the bar or no action is left. Without a provider the bar is unchanged.
- `@object-ui/app-shell`: the object list hands the ⋮ entries to the toolbar's bar and draws no ⋮ beside it. The entries, the description included, keep their test ids. A list with no toolbar action, the environment list, and the phone's top row keep their ⋮.
