---
'@objectstack/lint': patch
'@objectstack/plugin-webhooks': patch
'@objectstack/plugin-auth': patch
---

fix(lint)!: `os i18n extract` and `os i18n check` read the fields an object extension adds

Clause-②: yes (narrowing)
Metadata-protocol: none

<!-- adr-0087: not-required (no-migration-prescription) no authorable key, accepted value or stored row changes; what narrows is the coverage report, which now expects the translation keys of a field an object extension adds, and a translator fills them by adding bundle entries, which no metadata migration writes -->

A field added to an object through `objectExtensions`, the stack's own object or another package's, was never extracted, so its label, help, placeholder and option labels stayed in the source language in every locale. The shared walk now reads those fields as it reads an object's own, under the target object (`objects.<target>.fields.<field>.…`), whether or not the stack defines that object. For another package's object it asks for the added fields only, never for that object's own label.

**BREAKING** for a stack that adds a field through `objectExtensions`, to an object of its own or another package's, and runs `os i18n check --strict`, `os i18n check --threshold`, `os lint --i18n-strict` or `os i18n extract --check`. The coverage report now expects that field's `label`, `help`, `placeholder` and option labels in every supported locale, so a run that passed before without those translations can now fail and name the missing keys. The remedy is to add the translation: run `os i18n extract`, then translate the new `objects.<target>.fields.<field>` entries. `os i18n extract --check` fails on bundles generated before the upgrade, naming the files that are out of date, until you regenerate them by running the same command without `--check` (and without `--json`). `os i18n check` without those flags still exits 0 and lists the gap as a warning; `os validate` is unchanged.

Two platform fields now read in all 11 console languages: Webhook on an HTTP delivery (`sys_http_delivery.webhook_id`) and OIDC Client Secret on an SSO provider (`sys_sso_provider.oidc_client_secret`).
