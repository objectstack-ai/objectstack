---
'@objectstack/cloud-connection': patch
'@object-ui/app-shell': patch
'@object-ui/console': patch
---

feat(console): a public form shows the saved product name and logo

Clause-②: yes (widening)
Metadata-protocol: none

- A public form opened by its own link shows the product name and the logo saved in Setup, under Branding, above the form and above its closing message. Each is shown only if it was saved; with neither saved, nothing is shown. The name and logo of the deployment (`OS_PRODUCT_NAME`, `OS_LOGO_URL`) are never drawn there.
- A form embedded in a frame on another site shows neither. There is nothing to set.
- `GET /api/v1/runtime/config` answers `branding.saved: { productName, logoUrl }`: for each of the two, whether the served value comes from the Branding settings. `RuntimeBranding` of `@object-ui/app-shell` has the same optional member.
