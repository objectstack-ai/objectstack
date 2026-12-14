---
'@object-ui/app-shell': patch
---

fix(app-shell): the app made by 「同时创建应用」 carries the package description the author typed

Clause-②: no
Metadata-protocol: none

Creating a package in Studio with 「同时创建应用」 ticked made the app with a label but no description, so Studio · 应用 listed the new app with an empty description and its editor's description field was blank, although the author had just typed one for the package. The app is now created with the package's description. With no description typed, the app is created without one, as before.
