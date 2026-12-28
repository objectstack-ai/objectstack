---
'@object-ui/app-shell': patch
'@object-ui/console': patch
---

feat(app-shell): a phone starts on the home, with the apps and the workbench's menu

Clause-②: no
Metadata-protocol: none

Below 768 px:

- The home is the first page: the deployment's logo and product name at the top, no back arrow, and the bar at the bottom. It shows the greeting, the ask box where AI is served, the apps, then the workbench's own entries (Tasks, Notes and People by default) four in a row, from the same menu as the desktop home. With more than eight entries the last place is **More**, which lists them all.
- A swipe from the edge of the screen no longer opens the workbench's menu as a drawer over the home and the workbench's other pages. Inside an app it still opens the app's, and **All apps** at its top goes to the home instead of the page `/` opens, which could be the same app.
- **Home** in the bottom bar opens the home from every app. It used to open the current app's menu, which the back arrow opens.
- The back arrow on a page opened from the home returns to the home, at the same scroll position. A page opened from an app's menu still returns to that menu.
- The top of an app shows one name: the open area's, or the app's where it has no areas. The accessible name keeps both.
- The app switcher no longer lists the workbench. Pressing an app or one of its areas opens the app's menu page, in the area last used or the one pressed. An app with areas used to open on the page last open there.
- An override of `workbench_home` that leaves out or hides `workbench:apps` still draws the apps on a phone.

Windows from 768 px wide are unchanged.
