---
'@object-ui/app-shell': patch
---

fix(studio): a new app's publish no longer replaces a same-name app another writer published first

Clause-②: no
Metadata-protocol: none

The two doors that create an app and make it live at once, the create-package dialog's "Also create an app" and the console's create-app wizard, now publish the new app as a create (`If-None-Match: *`, beside the existing pin on the draft the create wrote). An app another writer published under the same name between the draft write and the publish is refused instead of being replaced by the new, empty app. The create's own draft is taken back, and the author is told the name is taken, in the same sentence a taken name gets when the draft write itself is refused. No prop or metadata changed. Nothing to migrate.
