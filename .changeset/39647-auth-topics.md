---
'@objectstack/plugin-auth': patch
---

feat(plugin-auth): the auth SMS topics carry their texts as catalog keys in eleven languages and declare the variables they send; shown in the reader's language once the preference-options door passes the caller's locale (#39969)

Clause-②: no
Metadata-protocol: none

Who sees it: an administrator picking `auth.phone_otp` or `auth.phone_invite` for a notification template or preference, and anyone who writes a template row for either. The texts are shown in the administrator's language only once the preference-options door passes the caller's locale (#39969); until then that door serves the English fallback.

- **Before:** the two topics registered with the messaging service's topic registry carried English text only and declared no variables. A stored SMS template row for either topic was rendered by auth's own interpolation, which read only `{{ name }}`: a row written with `{{ payload.code }}`, the spelling the template form offers, sent the text without the code.
- **After:** each topic's name and description, and each variable's description, is a key of the package's new translation bundle (eleven languages, loaded into the `i18n` service on `kernel:ready`), with the English as the fallback. `auth.phone_otp` declares `code`, `appName` and `minutes`; `auth.phone_invite` declares `appName`, `baseUrl` and `loginUrl` — exactly what each send hands its template. A row renders each of them as `{{ name }}` or `{{ payload.name }}`, through the messaging renderer's own plain-text interpolation.

Nothing to do on upgrade.
