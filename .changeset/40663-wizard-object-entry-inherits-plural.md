---
'@object-ui/plugin-designer': patch
---

fix(plugin-designer): the app creation wizard writes its generated object menu entries with no label, and its menu preview shows the plural

Clause-②: no
Metadata-protocol: none

Who sees it: anyone who builds an app with the Studio's app creation wizard.

- **Before:** each object entry the wizard generated was saved with the object's authored English plural as a fixed `label` ("Projects"), so the menu showed that English text in every language and kept it after the object's plural label was renamed. The wizard's Navigation step previewed the same entry with the object's singular label ("Project").
- **Now:** a generated object entry is saved with no `label`. The menu shows the object's plural label, else its label, for the viewer's language, and follows a later rename. The Navigation step previews the entry as the menu shows it: the plural label, else the label. A label already stored on an entry of an app you edit is kept as written.
- The wizard no longer reads each object's authored definition before the Navigation step, so that step opens at once. Its `readAuthoredObject` prop is no longer read and is marked deprecated.

Nothing to do on upgrade. Apps already saved by the wizard keep the label they stored: to let such an entry follow the object's plural label, clear the entry's label in the app's navigation.
