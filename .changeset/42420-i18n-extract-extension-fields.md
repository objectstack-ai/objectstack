---
'@objectstack/lint': patch
'@objectstack/plugin-webhooks': patch
'@objectstack/plugin-auth': patch
---

fix(lint): `os i18n extract` and `os i18n check` read the fields an object extension adds

Clause-②: no
Metadata-protocol: none

A field a package adds to another package's object through `objectExtensions` was never extracted, so its label, help, placeholder and option labels stayed in the source language in every locale. The shared walk now reads those fields as it reads an object's own, under the target object (`objects.<target>.fields.<field>.…`), whether or not the stack defines that object. It asks for the added fields only, never for the target object's own label.

`os i18n check` and `os lint` therefore count an extension field's missing translation, as they count any other field's. A run that treats missing translations as errors (`--strict`, `--threshold`, `--i18n-strict`) can fail on a stack that passed before: run `os i18n extract`, then translate the new keys. `os validate` is unchanged.

Two platform fields now read in all 11 console languages: Webhook on an HTTP delivery (`sys_http_delivery.webhook_id`) and OIDC Client Secret on an SSO provider (`sys_sso_provider.oidc_client_secret`).
