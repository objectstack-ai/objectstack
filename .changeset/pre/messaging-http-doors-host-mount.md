---
'@objectstack/service-messaging': patch
---

fix(service-messaging): a host that owns the socket can mount the messaging doors for a kernel with no `http-server`

`MessagingServicePlugin` mounted its HTTP doors (`/api/v1/messaging/*`: the
caller's own notification preferences, the Slack link doors, the in-app
message door, the notification template preview and the preference options)
only on its own kernel's `http-server`. A kernel without one, such as a
hosted environment kernel whose host worker owns the socket, warned once and
served the doors nowhere, so Account › Notification Settings read nothing
there.

The plugin now also registers `MESSAGING_HTTP_DOORS_SERVICE`
(`'messaging-http-doors'`, exported with its `MessagingHttpDoors` type) at
`init`. Its `mount(http)` registers the same routes on a server the host
supplies, bound to this kernel's own services and read per request. A kernel
with its own `http-server` mounts the doors on it at `kernel:ready` exactly as
before.

Clause-②: no
Metadata-protocol: none
