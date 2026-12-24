---
'@objectstack/spec': minor
'@objectstack/runtime': patch
'@objectstack/rest': patch
'@objectstack/cli': patch
'@object-ui/app-shell': patch
---

fix(packages): a package export carries the menu entries it adds to other apps, and names every part it leaves out

Clause-②: yes (widening)
Metadata-protocol: added

An app can add entries to the menu of another app. Move such an app to another server with `os package export` and `os package install`, and the entries are now in the other app's menu there too. Before, they were missing, and neither the export nor the install said so. If the other app is not installed on the target server, the install does not say it; the entries appear when that app is installed.

The exported file now also keeps the app's type, scope, description, languages, default datasource name, install modes, metadata kinds, and the versions of the platform it supports. Before, an install of the file:

- could load the starting data of every language, not only the app's own;
- could not check the app against the version of the server;
- was refused as an unmanaged install, until somebody added the install modes to the file by hand.

The `leftOut` list now also names the parts of an app that are not items: its code (the functions by name), and the settings of the server that its project starts, such as the capabilities it needs. Two reasons are new, `code` and `deployment_settings`. No value is ever in the list: no setting, password, path or code. The closing lines of `os package export` show these entries too.

No install rule changed, but a new file tells an install more, so an install can refuse it where the file of an older version said nothing. The answer says why:

- The app states that it does not support that version of the platform.
- The app permits only an unmanaged install, and the install is a managed one.
- The app adds menu entries to another app, or registers metadata kinds, and the install is an unmanaged one. A copy cannot carry these; install such an app managed. (An unmanaged install refused the older files too, for their missing install modes.)

The dialog that deletes a package lists only the package's own items. Since the `leftOut` list was added, it showed that list as one more kind of item.

Nothing to migrate. Export a package again to get the complete file.
