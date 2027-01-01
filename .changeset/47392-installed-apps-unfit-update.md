---
'@objectstack/cloud-connection': patch
'@object-ui/app-shell': patch
---

fix(marketplace): Installed Apps no longer offers an update this system cannot run

Clause-②: yes (widening)
Metadata-protocol: none

- Setup, Installed Apps said "Update available" for a newer version that the marketplace list already marks as one this system cannot run, and the install then refused it. The Update column now names that version with the list's own mark and offers no upgrade, and the count above the list leaves it out.
- `GET /api/v1/marketplace/packages/:id` carries this server's verdict, `protocol_check`, on `package.latest_version` and on each entry of `versions`, as `GET /api/v1/marketplace/packages` does on its rows: `{ "compatible": true }`, or `{ "compatible": false, "code": "OS_PROTOCOL_INCOMPATIBLE" }`. It is absent where the version declares no range the server can read. An answer that carries a verdict has no `etag` and no `last-modified`.
- Without a verdict, as from a hosted control plane or an older server, the page says what it said before.
