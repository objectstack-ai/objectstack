---
'@objectstack/spec': minor
'@objectstack/runtime': patch
'@objectstack/metadata-protocol': patch
'@objectstack/cli': patch
---

fix(packages): a package export carries its starting data, translations and email texts, and names what it leaves out

Clause-②: yes (widening)
Metadata-protocol: added

An app moved to another environment with `os package export` and `os package install` now arrives with its starting data, its translations, its email templates in every language, and the choices it adds to shared picklists. Before, these were missing on the other side, and neither the export nor the install said so.

An export now also lists what it does not carry, in a new `leftOut` list: the type, how many, the names, and the reason. A datasource, for example, is named and not exported, because it holds the connection details of the environment. The names are given only to a reader who may see those items; the count and the reason are always given. No connection setting or credential is ever in the list. When nothing was left out, there is no list. An export from an older version has no list either, so its absence there says nothing.

The closing lines of `os package export` show the list for each package, and say that business records, users and position assignments are not part of a package.

Translations made in a customization package (`….custom`) are named as left out, because the install of such a package does not accept them. Its starting data is in the file, but the install does not load it and says so.

An unmanaged install now accepts a package whose email template exists in several languages. Before, it refused such a package as two items with one name.

Nothing to migrate. Export a package again to get the complete file.
