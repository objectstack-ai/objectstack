---
'@object-ui/app-shell': patch
'@object-ui/i18n': patch
---

fix(console): New Package no longer defaults to an id under `com.objectstack.`, and opens in place instead of jumping to 「已安装应用」

Clause-②: no
Metadata-protocol: none

In an organization whose slug is `objectstack`, the create-package dialog derived the default id `com.objectstack.<name>` from the display name. Every install door refuses ids under that prefix as the platform's own, so Create failed with a long `INVALID_REQUEST` banner on the default the dialog had offered. The dialog now leaves such an organization slug out of the derived id (giving `com.<name>`, as with no organization), and an id typed under `com.objectstack.` is flagged under the ID field and keeps Create disabled instead of being sent.

The console's new-package doors outside Setup (Home's 「New blank app」, 「Add app」 in the sidebar, workbench, Home's empty state and the marketplace's empty state, and the `/ai` screen) used to navigate to Setup → Packages (「已安装应用」) with the dialog open. For an author who may open that page they now open the same dialog over the current page; a created package still lands in Studio on its Overview. A new-tab click, and an author who may not open Setup → Packages, keep the existing link. No prop or metadata changed. Nothing to migrate.
