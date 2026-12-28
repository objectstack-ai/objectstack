---
'@objectstack/metadata-protocol': patch
---

Clause-②: no
Metadata-protocol: none

fix(metadata-protocol): after an app is uninstalled on the running server, the metadata list no longer names it on a stored form of the same name bound to no app. The metadata service kept the registration of an app of the booted artifact after the uninstall, and the list let the stored form stand in for it under the app's id, while the read of the form by name named no app. A stored row bound to no package now stands in for an app's item, of the types an app's own item seals (`app`, `page`, `dataset`, `book`, `mapping`, `form`), only while the app ships the name; the list and the read by name answer the same form.
