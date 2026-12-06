---
'@object-ui/console': patch
'@object-ui/app-shell': patch
---

feat(console): every sign-in lands by one order, with the workbench after the last app

Clause-②: no
Metadata-protocol: none

Who sees it: every signed-in user, on a desktop and on a phone, after sign-in and whenever they open `/` or `/home`.

- **One order at every width.** `/` and `/home` resolve the landing the same way on a desktop and on a phone: the app the product declares `isDefault`, then the first app a permission set the user holds marks `default_on`, then the app they last used, then the workbench (`com.objectstack.workbench`), then the first product app they can see. Only a user with none of those sees the no-apps page at `/home`. A deep link still wins: sign-in returns to the address it captured.
- **New users land on the workbench**, never on Setup and never on an empty page. Existing users keep landing in the app they last used.
- **`isDefault` and `default_on` now win over the last app.** Before, the last app came first on both widths, and `default_on` came before `isDefault`.
- **A workbench a permission set hides is skipped**: that user lands in the first product app they can see.
- **On a phone**, several apps and no record used to open the app list at `/home`; that address now resolves like `/`. A phone also reads `default_on` now, and chooses only among the apps the user's permission sets show.
- The chrome's Home affordances (the logo, the sidebar's Home row) follow the same order from 768 px up; on a phone they name the declared landing or `/home`, which resolves the order. In `@object-ui/app-shell`, `resolveDesktopHomePath` is renamed `resolveHomePath`, and `WORKBENCH_APP_PACKAGE_ID` and `isWorkbenchApp` are exported.
