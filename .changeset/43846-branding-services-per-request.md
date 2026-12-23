---
'@objectstack/cloud-connection': patch
'@objectstack/service-settings': patch
---

feat(cloud-connection): a host that serves several environments can show each one its own saved Branding

Clause-②: yes (widening)
Metadata-protocol: none

`RuntimeConfigPlugin` takes a new optional `resolveBrandingServices(c)`. A host whose one plugin serves many environments names, per request, the `settings` service and the logo door (`settings.branding-logo-door`) that `GET /api/v1/runtime/config` reads the saved Branding from. Until now both came from the kernel the plugin is mounted on, so a name, logo or colour saved in an environment that runs on its own kernel was never shown.

With the option given, the mounting kernel's own Branding settings are never read. `undefined`, an answer without `settings`, or a throw means nothing is saved for that request, and the deployment's branding is served. A throw and a failed settings read are each logged once per process. The order of sources does not change: the saved value, then `resolveDefaultLogoUrl` for the logo, then the plugin option, then the environment variable.

`@objectstack/service-settings` now exports `brandingLogoDoorOptions`, so such a host can mount `registerBrandingLogoDoor` for each environment without its own copy of which saved row and which file the door may serve. It needs only the kernel's `getService`; a `logger` is used when there is one.

A host that passes no `resolveBrandingServices` serves what it served before.
