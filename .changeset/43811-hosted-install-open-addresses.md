---
'@object-ui/app-shell': patch
---

fix(app-shell): an app installed into a hosted environment shows the addresses it opens without a sign-in

Clause-②: no
Metadata-protocol: none

Who sees it: an administrator who installs or updates an app in a hosted environment from the console.

- **The install result lists them.** When the app opens addresses that anyone can call without signing in, the install dialog on its marketplace page and the install of a package from your organization's list name each one. An update marks the ones it adds as new. A self-hosted server already did this.
- **The app's page keeps them.** For as long as the app is installed in that environment, its marketplace page lists the addresses it opens.
- **Not read yet is not "none".** While the environment is still loading the new version, the page says that the addresses could not be read and that the app may open some. Once the environment serves the app, the page reads them again and lists them.
- An app that opens none shows nothing.

The console draws what the control plane answers as `openAddresses`. A control plane that does not send it yet shows nothing, as before.
