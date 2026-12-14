---
'@objectstack/service-automation': patch
---

feat(service-automation): export the vendor app-credential token exchange from the package entry

Clause-②: no
Metadata-protocol: none

`@objectstack/service-automation` now exports `requestAppCredentialToken` and `APP_CREDENTIAL_EXCHANGES` (with the `AppCredentialExchange`, `AppCredentialToken` and `AppCredentialTokenRequest` types) from its package entry. They are the same functions the connector runtime already uses for the Feishu, DingTalk and WeCom app-credential exchange (ADR-0143 D2.2); a host that keeps its own token cache can now call the exchange directly instead of reimplementing it. Nothing changes in how they behave.
