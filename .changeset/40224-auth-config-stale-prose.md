---
'@objectstack/spec': patch
---

docs(spec): two auth-config descriptions now match the console

Clause-②: no
Metadata-protocol: none

- `features.organizationEditions` (the `PUBLIC_AUTH_CONFIG_NON_FLAG_KEYS` docblock) no longer says no form reads it: the console create-organization dialog draws it. The `developerEditionCreate` registry note says the same, and that the dialog reads the list, not that boolean.
- `features.signUpOffer`'s description no longer promises the offer is never drawn for a deployment's first account: the register page withholds it once its owner probe has answered that the deployment has no owner yet, so the offer can show for a moment before that answer, or when the probe fails.

Prose only: no key, value, shape or enum changes.
