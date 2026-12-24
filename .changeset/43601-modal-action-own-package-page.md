---
'@object-ui/app-shell': patch
---

fix(app-shell): a modal action opens the page its own package ships

Clause-②: no
Metadata-protocol: none

When two installed packages ship a page of one name, a `type: 'modal'` action that targets the name now opens the page of the package the action belongs to. Before, both packages' actions opened the same page, or both were refused as if no page had the name.

The package is read from the action, else from the object that declares it, else from the page the button is written on. This covers actions in a list's toolbar, a row's menu, the selection bar and a record's header, and buttons on a page.

An action that targets a page its own package does not ship, such as a page of a package it depends on, opens the page it opened before; the console asks its own package for the page first, which is one more request. Where the action's package is the only one that ships the name, the console sends the same requests as before. A target that names no page is refused with the same message.

An action started from the navigation, a dashboard or the account menu still reads its target by name alone.
