---
'@object-ui/app-shell': patch
'@object-ui/i18n': patch
---

fix(console): an install result says which unique rules are not in force

Clause-②: no
Metadata-protocol: none

- When records here already repeat a value that an installed package declares unique, the rule is not in force and repeated values are still accepted. The Console now says so in the result of an install, on an app's Marketplace page, on the Marketplace page for an app of your organization, and after an import in Installed Apps. It names each rule by its object and field.
- The note also says what to do once the repeated records are corrected: reinstall the app, import the same file again, or, for an unmanaged copy, change and save the object in App Studio.
