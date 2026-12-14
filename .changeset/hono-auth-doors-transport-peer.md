---
'@objectstack/hono': patch
---

Clause-②: no
Metadata-protocol: none

fix(hono): every door into the auth service carries the transport peer

`createHonoApp` reads the connecting peer with one reader: the host's
`transportPeerAddress` when it supplied one, else the Node socket. The
`/auth/*` mount already handed that peer to the auth service. The dispatcher
catch-all (`${prefix}/*`) and the mount's dispatcher fallback now hand the
dispatcher the same peer, as `IHttpRequest.remoteAddress` on the request,
which is where its `/auth` domain and its identity step read it. With no peer
reported the request carries none. No new option; no change for a host that
reads no peer.
