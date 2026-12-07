---
'@object-ui/app-shell': patch
---

feat(console): a Studio list click on a dashboard opens its app in design mode with that dashboard selected, and the design bar's × goes back to the list

Clause-②: no
Metadata-protocol: none

Opening a dashboard from an App Studio list no longer swaps into a separate edit state of the dashboard:

- the click opens the dashboard's app (the same app as before) in design mode with that dashboard selected and editable in place; the bar's 「Save」 and 「Cancel」 are its only Save/Cancel. The click carries the selection by item type and name, and the page that draws the item takes it, so another designable kind joins by its page taking the selection;
- the design bar draws a × after 「Save」 that goes back to the App Studio list the click came from, wherever in the app the mode has moved since. While anything is staged it asks first; staying keeps every staged change, going drops them and returns to the list. The 「New dashboard」 entry from a Studio list draws the same ×;
- while the bar draws its ×, the page header's own × back to App Studio is not drawn; once the mode is off (after 「Save」, 「Cancel」 or a reload) the page's × is back and still returns to the list, because the page address keeps it (`?studio=`);
- a dashboard with no published version still opens App Studio's own item page, and a report still opens in its builder;
- the app route `design/dashboard/NAME`, which nothing in the console linked to, is removed; a dashboard is designed in place in design mode.
