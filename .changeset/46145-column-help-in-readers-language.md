---
'@objectstack/spec': patch
'@objectstack/platform-objects': patch
'@objectstack/plugin-sharing': patch
---

fix(i18n): the help on a list's column header reads in the reader's language, without machine names

Clause-②: no
Metadata-protocol: none

A list's column header shows its field's description. Three of those texts were not written for the reader:

- The columns the platform adds to an app's object (owner, created and last modified, organization, business unit, company, queue) had a translated label but an English description. The description is now served in Chinese, Japanese and Spanish too, the languages their labels have. A description an author wrote is served as written.
- The Users list's "Identity Source" named its stored values (`idp_provisioned`, `env_native`, `idp_pending`). It now names them by their labels, in all eleven languages.
- The "Record" of a record share and of a share link named the column `object_name`. It now points to "Object", in all eleven languages.
