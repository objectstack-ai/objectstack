---
'@object-ui/app-shell': patch
'@object-ui/i18n': patch
---

feat(app-shell): the workbench home shows your apps as an untitled Dock under the greeting; the 「My apps」 right rail is gone

Clause-②: no
Metadata-protocol: none

Who sees it: everyone who opens the workbench home.

- **Before:** the apps sat in a 「My apps」 rail on the right from 1280 px; below that width the rail dropped to the bottom of the page, so a new user scrolled to the end to find any app.
- **Now:** one row of large app icons sits right under the greeting (and under the ask-AI box), with no title. It lists your product apps only (the workbench, Setup, Studio and the other platform apps are left out), in the app switcher's order, as many as fit the width and at most eight, then a thin divider and an 「All apps」 tile that opens the command palette's app list. Nothing wraps to a second row. 「Today」, 「Recently accessed」 and the activity feed now take the full width.
- A member with no product app sees 「No apps have been set up for you yet」 in the row, before 「All apps」. An administrator with none keeps the 「Add app」 doors in the main column, as before. With product apps installed, an administrator adds an app from the sidebar app menu's 「Add app」 on screens 768 px and wider; on a phone (below 768 px) the shell draws no sidebar app menu, so the workbench home offers no 「Add app」 until the 「All apps」 panel (#39942) brings one.
- The launcher strip no longer sorts apps starred with the retired app-card star first; it keeps the app list's order.
