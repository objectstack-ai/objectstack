---
'@object-ui/app-shell': patch
'@object-ui/i18n': patch
---

fix(ui): on a cloud-connected environment, an app installed from a file has Details and Uninstall again

Clause-②: yes (widening)
Metadata-protocol: none

- In Setup, Installed apps, a cloud-connected environment listed the actions of the cloud's installs only, so an app installed on the system itself, from its file for example, had no Details and no Uninstall. It now has both, as on an environment that is not connected.
- An app on both lists is one row and stays managed in the cloud. Its version is the one that is running, or the one the cloud lists when the system did not load the app.
- When the system's own list of installed apps cannot be read on a connected environment, the cloud's apps stay on the page and the page says what is missing.
