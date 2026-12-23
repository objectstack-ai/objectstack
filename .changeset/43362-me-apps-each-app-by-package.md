---
'@objectstack/plugin-hono-server': patch
'@objectstack/plugin-auth': patch
---

fix(plugin-hono-server,plugin-auth): `GET /me/apps` lists every app a person may open, also two apps of one name

Clause-②: no
Metadata-protocol: none

- `GET /api/v1/me/apps` judges each app on its own. When two packages hold an app of one name, both are listed if the person may open both, and each entry names its package in `_packageId`, as `GET /api/v1/meta/app` does. One of the two was missing before, and an app that needs a permission the person does not hold could hide the other one from them.
- The app of a disabled package leaves the list, also when the server booted with that package, and is back once the package is enabled. It stayed listed before.
- A calendar link whose view cannot be read because of a fault on the server answers `500`. It answered `404`, which tells a calendar app that the link is gone. Making a link at such a moment answers a server error too, not `400`. A link whose view is gone, disabled or ambiguous still answers `404`.

A `hidden` tab setting names an app, so it hides every app of that name.
