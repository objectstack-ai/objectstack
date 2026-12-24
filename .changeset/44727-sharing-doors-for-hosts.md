---
'@objectstack/plugin-sharing': patch
---

fix(plugin-sharing): a host that owns the HTTP socket can mount the sharing-rule object list

Clause-②: yes (widening)
Metadata-protocol: none
Skills-docs: none — no published skill teaches host composition

`GET /api/v1/sharing/shareable-objects` answers the objects a sharing rule can take effect on, for the console's sharing-rule object picker. `SharingServicePlugin` mounted it only on its own kernel's HTTP server, so a kernel without one (a hosted environment, whose host owns the socket) served it nowhere, and the picker fell back to listing every object.

The plugin now registers a kernel service, `SHARING_HTTP_DOORS_SERVICE` (`sharing-http-doors`), whose `mount(http)` registers the same route on the server the host passes, bound to that kernel's own services. `@objectstack/plugin-sharing` exports the constant and the `SharingHttpDoors` type. This is the seam `@objectstack/service-messaging` already offers as `MESSAGING_HTTP_DOORS_SERVICE`.

- **A server with its own HTTP server** (`os serve`, `os dev`): unchanged.
- **A host that serves several kernels**: read the service from the kernel the request belongs to and call `mount` with its route table.
