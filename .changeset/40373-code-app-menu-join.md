---
'@object-ui/app-shell': patch
---

fix(console): a new report or object in an installed or code-defined app's customization package joins that app's menu

Clause-②: no
Metadata-protocol: none

- A report created from the report builder inside an app whose own package is read-only (an installed or code-defined app) is saved in that app's customization package; its first save now also adds it to the menu of the app the builder was opened in, saved as that app's customization, through the design mode's menu save (a draft pending on the app is refused, never overwritten).
- A new object created in Studio on such an app's package does the same: it joins the menu of the app Studio was opened from, or, when Studio was not opened from one of the package's apps, the package's app when there is exactly one.
- Outside a customization package nothing changes: an item joins its package's app only when the package has exactly one. A menu that cannot be saved keeps the item and warns that the menu was left as it was; add it in the app's Design mode then.
