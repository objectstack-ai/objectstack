---
'@objectstack/scenarios': patch
---

fix(scenarios): the gallery export carries the release notes that an app's manifest names

Clause-②: no
Metadata-protocol: none

- The source of an exported app now holds the file `releaseNotesPath` names in `objectstack.manifest.json`, as it holds the one `readmePath` names. Before, `os validate` failed on the exported source of such an app. A file that is missing or lies outside the project keeps the app out of the export, with its reason.
