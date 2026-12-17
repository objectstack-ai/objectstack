---
'@objectstack/spec': patch
---

fix(spec): Studio's app editor shows the app's navigation items in the property panel

Clause-②: no
Metadata-protocol: none

The app authoring form declared `navigation` as a composite, but an app's `navigation` is a list of items. Studio's composite face reads a list as an empty object, so the property panel's Navigation field was empty while the canvas counted the app's items. The form now declares `navigation` as a repeater, the face that edits a list row by row, so the panel shows the same items the canvas counts.

The repeater face heads each row property with its schema title, so every navigation item property (`id`, `label`, `objectName`, `pageName`, `url`, `children` and the rest of the nine item types' keys) now carries an English title. Titles are display text only: what an app may declare, its defaults and how it parses are unchanged.
