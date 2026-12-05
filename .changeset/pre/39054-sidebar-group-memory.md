---
'@object-ui/layout': patch
---

feat(layout): the sidebar remembers each user's open and closed groups in the browser, and opens the group holding the current page

Clause-②: no
Metadata-protocol: none

A navigation group's open state used to be decided once, when the sidebar mounted, and was then forgotten: a reload put every group back to its authored default, and moving to a page inside a collapsed group (a link, Back, or a jump from the command palette) left that group closed over the page you were on.

- A user's own expand or collapse of a group is now kept in the browser's local storage, per signed-in user, per app and per group. It wins over the group's authored `expanded` in either direction: a group the user opened stays open after a reload even when it declares `expanded: false`, and a group the user closed stays closed.
- Whenever the current page changes to one inside a closed group, that group opens. Opening it for the page is not the user's choice and is not stored: back on a page outside the group, a reload shows it as the user last left it.
- With no signed-in user nothing is stored, so one person's choice never reaches another person on a shared browser. Storage that cannot be read or written (a private window, blocked site data, a full quota) is treated as "nothing remembered": the sidebar draws the authored defaults and toggles still work for the session.
- A group's length still never decides whether it is open.

`NavigationRenderer` keeps its props unchanged. The user is read from the `currentUserId` of the `templateContext` it is already handed, and the app from its `basePath`. A host that passes no `currentUserId` gets groups that open by the route and their `expanded`, as before. The choice stays in the browser: it does not follow the user to another device.
