---
'@object-ui/app-shell': patch
---

feat(console): the workbench is the first app row of the app switcher, desktop and phone

Clause-②: no
Metadata-protocol: none

Who sees it: every user offered the workbench app (`com.objectstack.workbench`, app name `workbench`). From inside any app, the first app row of the top-left switcher opens the workbench, so the way back to it is the same row everywhere.

- **Desktop app menu.** The menu the app's name opens at the top of the sidebar (`SidebarAppMenu`, and the docs portal's 「Your apps」, which draws the same list) lists the workbench first; the other apps keep their order, and 「Design mode」, 「Edit app」 and 「Add app」 are unchanged. The top bar's app pill dropdown (`AppSwitcher`) does the same in its 「Switch Application」 group.
- **Phone list.** The list the top-left pill opens (and a phone's `/home`) draws the workbench as its first row, above 「Current app」; inside the workbench it is the current app, checked, and is not drawn twice. Search narrows it like any other row; Setup stays last.
- Only the order changes. Whether the workbench is offered stays the launcher list's answer (`/me/apps`): a permission set that hides it hides its row, and a deployment that does not register it draws the switcher exactly as before. The app is recognised by its package id, then by its name.
