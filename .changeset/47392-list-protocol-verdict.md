---
'@objectstack/cloud-connection': patch
'@object-ui/app-shell': patch
---

feat(marketplace): the marketplace list marks an app whose newest version this system cannot run

Clause-②: yes (widening)
Metadata-protocol: none

- Setup › Marketplace marks such an app in the list, with the mark its page already has. The app stays listed and its page opens as before. An installed app whose newest version does not fit carries the mark in place of "Update available".
- `GET /api/v1/marketplace/packages` gains `latest_version.protocol_check` on each row whose version declares a protocol range (`engines`): `{ "compatible": true }`, or `{ "compatible": false, "code": "OS_PROTOCOL_INCOMPATIBLE" }`, the code the install answers. It is this server's own verdict, made for each answer. A row without a range, or with one the server cannot read, has no such key: it was not judged.
- The verdict is about the declared range only. A version refused for its content is still found on the app's page, which asks the server before anyone presses Install.
- A list answer with a verdict no longer carries the catalog's `ETag` and `Last-Modified`, which describe the catalog's own body.
