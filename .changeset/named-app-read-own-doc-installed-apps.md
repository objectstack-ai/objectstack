---
'@objectstack/metadata-protocol': patch
---

fix(metadata-protocol): a doc read naming an app answers that app's own doc when both apps that ship it were installed on the running server

Clause-②: no
Metadata-protocol: none

Two installed apps can ship a doc of the same name, and the environment can have a stored doc of that name that belongs to no app. When both apps had been installed on the running server, `GET /api/v1/meta/doc/NAME?package=APP` answered the stored doc under APP's `_packageId`, for either app, right after the install and after every restart. It now answers APP's own doc, as it already did when at least one of the two apps came with the booted artifact.

- The read that names no app still answers the stored doc.
- An app that ships no item of the name gets the answer it got before.
- A stored view that belongs to no app still answers for each app that ships the view: it is that app's customization.
- The same by-name read of a `form` moves the same way on a kernel with an environment, which is what `os dev` boots. On a kernel with no environment, the app that was installed first can still answer the stored form.
- While one of the two apps is disabled, the read that names no app is answered as the other app's read. For a stored form, and for a doc or form a plugin registers for no app, it moves with that read: it answers the enabled app's own item.

No stored data changes and nothing has to be migrated.
