---
'@objectstack/cloud-connection': patch
---

feat(cloud-connection): a host can answer the default logo per request

Clause-②: yes (widening)
Metadata-protocol: none

`RuntimeConfigPlugin` takes a new optional `resolveDefaultLogoUrl(c)`. A host that serves many environments from one plugin can now show each one its own logo in the console, on the sign-in page and in link previews, where the static `logoUrl` option could name only one.

`GET /api/v1/runtime/config` serves `branding.logoUrl` from the first of these that has one: the logo saved in Setup → Branding, `resolveDefaultLogoUrl`, the `logoUrl` option, `OS_LOGO_URL`. The resolver is asked only when no Branding logo is served.

Only an absolute `https:` URL is taken from it. Any other address is refused and a throw is caught: the deployment's own logo is served, and each of the two is logged once per process. `undefined` means no logo for this request and is not logged. The route is anonymous, so the resolver must answer only a logo anyone may see.

A host that passes no resolver serves what it served before.
