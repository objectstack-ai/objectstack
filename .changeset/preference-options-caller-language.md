---
'@objectstack/service-messaging': patch
---

Clause-②: no
Metadata-protocol: none

`GET /api/v1/messaging/preference-options` now answers each registered notification topic's `label`, `description` and variable descriptions in the caller's language, as its header always declared: the request's `Accept-Language` first, else the organization's `localization.locale` setting. Before, the door resolved its caller with the language withheld, so every topic text came back as its English fallback whatever the caller asked for. A topic is translated only where the `i18n` service holds the sending feature's bundle with that topic's keys in the negotiated language; otherwise the English fallback is served as before. The other messaging doors still resolve their caller with no language.
