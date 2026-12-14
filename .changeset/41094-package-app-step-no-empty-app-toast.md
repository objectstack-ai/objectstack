---
'@object-ui/app-shell': patch
---

fix(studio): creating a package with its app no longer warns that the app it just created has no navigation entry

Clause-②: no
Metadata-protocol: none

The create-package dialog with 「同时创建应用」 / "Also create an app" ticked publishes the new package's app before the package has any object, so the publish answers the `app-navigation-empty` advisory. That publish now declares the finding as expected, the way Studio's new dashboard declares its empty canvas, so the admin sees only the success toast. Any other finding on that publish is still shown, and a later publish of an app that is still empty (API, CLI or AI) still reports it. The server's check is unchanged. No prop or metadata changed. Nothing to migrate.
