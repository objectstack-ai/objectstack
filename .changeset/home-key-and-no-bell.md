---
'@object-ui/app-shell': patch
---

feat(app-shell): a home key in every app, and no bell on a desktop

From a window 1024 px wide:

- Every app has a home key at its top left, before the app's logo. One press
  opens the workbench's home. While the sidebar is collapsed the key and the
  logo stand in the page's header, and the logo opens the app menu.
- **No bell is drawn.** The home key carries a red dot while a notification is
  unread or an approval waits for the person, and its name and tooltip say how
  many of each. Both are read from the home's menu. The toast and the desktop
  notification for a new message work as before, in every app and on the home.
  The product mark on the organization pages and the full-page chat carries the
  same dot and opens the same home.
- An app with areas shows the open area's name alone in the sidebar's first row;
  the tooltip gives the app and the area. An app without areas shows its own
  name, as before.
- The app menu no longer lists the workbench.

A narrower window, a phone, and a deployment that does not register the
workbench keep the bell and the app menu they had.

Clause-②: no
Metadata-protocol: none
