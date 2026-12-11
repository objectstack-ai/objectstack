---
'@object-ui/app-shell': patch
---

fix(app-shell): the Studio tool binding picker offers the targets the binding gate accepts, a base app's member packages included

Clause-②: no
Metadata-protocol: none

Who sees it: a Studio admin editing an AI tool record in an app's customization pair (`<app id>.custom`) whose app is made of several packages.

- **Before:** the binding picker offered the pair's own actions and flows plus those of the package named by cutting `.custom` off the pair's id. The tool-record door and the publish check accept more than that: every package of the app (its member packages too). So a member package's actions and flows were missing from the picker, and a tool already bound to one reopened marked "(not declared in this package)".
- **Now:** the picker reads the installed package list and asks the same pair relation the door and the publish check ask. It offers the record's own package and every package the pair customizes, each target marked with the package it comes from. A platform package (scope `system` or `cloud`) is never offered, nor is a declared dependency of the app or another app. A tool bound to a member package's action or flow reopens with its target selected and no flag.
- **Unchanged:** the door still decides what a tool record may run. A record of a package that is not a pair is offered its own package's targets only. With no package in the editor's address, the picker lists every action and flow, as before. If the package list cannot be read, the picker shows its load failure instead of a partial list.

Nothing to do on upgrade.
