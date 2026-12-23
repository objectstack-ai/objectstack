---
'@object-ui/core': patch
'@object-ui/app-shell': patch
---

fix(app-shell): an action in the navigation opens the page its own package ships

Clause-②: yes (widening)
Metadata-protocol: none

When two installed packages ship a page of one name, a `type: 'modal'` action started from an app's navigation, the command palette or the account menu now opens the page of the package that ships the action. Before, it opened the page the console happened to hold under that name, or was refused as if no page had the name.

- A page entry in the navigation that has no label of its own now shows the label of the open app's page, also where the console could not take the page from the app's bundle, such as in the draft preview. Before, it could show the label of another package's page, or the page's machine name.
- A `modal` action in a dashboard's header opens the page of the dashboard's own package.
- A button written on a page, whose name and target the objects of two packages also declare, opens the page of its own page's package when that is one of the two.
- The modal handler given to `ActionRunner` receives the action as a third argument. A handler that takes the target and the context alone works as before.

An action whose own package does not ship its target, such as a page of a package it depends on, opens the page it opened before; the console also asks the action's own package for the page, which is one more request. The label of a navigation entry for such a page reads the page list once where the console could not take the page from the app's bundle. Where the package of the action, or of the open app, is the only one that ships the name, the console sends the same requests as before.
