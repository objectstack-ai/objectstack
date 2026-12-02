---
'@objectstack/cloud-connection': patch
'@object-ui/app-shell': patch
'@object-ui/i18n': patch
---

fix(console, cloud-connection): a schema upgrade can be confirmed through the install-local door and the tenant-runtime install door too

Clause-②: yes (widening)
Metadata-protocol: none

An upgrade whose new version renames or retypes stored fields is refused `409 SCHEMA_UPGRADE_CONFIRMATION_REQUIRED` until the same request carries the finding set's token. The marketplace dialog on a control-plane console confirms it since the previous release; the two other install doors had no way to, so the same upgrade failed there with no path forward in the console.

- **Self-hosted runtime (install-local).** When the runtime refuses a local Install or Reinstall for want of that confirmation, the confirm in front of Install opens again and lists each change in words, in the reader's language, with a line saying this runtime asks for the confirmation. Its button reads **Confirm changes and update** and sends the refusal's token as `confirmSchemaUpgrade`; a token the findings have outgrown is refused again and the fresh list replaces the old one. A refusal that lists no changes says the install cannot be confirmed from the console, instead of the raw refusal text. Opening the confirm again from the page starts over.
- **Hosted environment (`POST /api/v1/cloud-connection/install`).** The route now takes `confirm_schema_upgrade`, the control plane's own param name, and forwards it to the control plane's install action; absent or `null`, nothing is forwarded and the request is the one it always was. Anything but a non-empty string (`true`, `''`, a number) is refused `400 INVALID_REQUEST` naming the key, before the control plane is asked. The route relays the control plane's refusal as it was, so the hosted install dialog lists the refusal's own changes and its next click sends their token. This runtime serves no upgrade-plan route, so the hosted dialog reads none.

Nothing to migrate.
