---
'@object-ui/app-shell': patch
---

**Shipped in 19.0.0-next.6**, whose CHANGELOG missed this entry; listed here one prerelease late.

fix(console): a new report joins the menu of its package's one app on its first save

Clause-②: no
Metadata-protocol: none

- Saving a new report in the report builder now adds it to the menu of its package's app, as a new object made in Studio is: only when the package has exactly one app, only when no menu entry already opens the report, through the design mode's menu save (a draft pending on the app is refused, never overwritten). The entry carries no label, so it shows the report's own label.
- With no app or several apps in the package the menu is left as it is. A menu that cannot be saved keeps the report, lands on its page, and warns that the menu was left as it was; add the report in the app's Design mode then.
- `addNewItemToAppMenu` and `addNewReportToAppMenu` share the object path's mechanism; `addNewObjectToAppMenu` keeps its behaviour.
