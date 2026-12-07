---
'@objectstack/spec': patch
'@objectstack/core': patch
'@objectstack/platform-objects': patch
'@objectstack/plugin-auth': patch
'@objectstack/service-automation': patch
'@objectstack/service-storage': patch
'@object-ui/i18n': patch
---

fix: the remaining runtime, help and console strings name the Setup path Setup shows

Clause-②: no
Metadata-protocol: none

Who sees it: an author reading a refusal, an administrator reading a boot line, a degraded connector, a field's help text or the two-factor enrollment message, in English and in the ten translated languages. Setup was regrouped, and these strings still sent the reader to a group or page that no longer exists. Each now names the group and entry Setup shows:

- **SMS provider** (`@objectstack/spec`, the stack `sms` block refusals and the `retries` description): Setup → Notifications → SMS Channel, was Setup → Settings → SMS Delivery. One stack definition now gives one answer; the `sms` key description already said SMS Channel.
- **Connector credentials** (`@objectstack/spec` connector-entry credential refusals, the `@objectstack/service-automation` degraded reason of an instance whose credential is not set): Setup → Integrations & Developer → Connector Credentials, was Setup → Connector credentials.
- **File storage** (`@objectstack/service-storage`, the multi-replica local-storage refusal): Setup → Audit & Data → File Storage, was Setup → Settings → File Storage.
- **Auth settings page** (`@objectstack/plugin-auth`, the two boot warnings about the page's live status and declared defaults): Setup → Login & Security → Sign-in Methods, was Setup → Authentication.
- **Default currency** (`@objectstack/plugin-auth`, the new-organization currency lines): Setup → Company Settings → Language & Region, was Setup → Localization.
- **API key lifetime ceiling** (`@objectstack/core`, the `400` refusal of an `expires_at` past the policy's maximum): names Setup → Login & Security → Sign-in Methods → API keys, was "the Authentication API key policy". The sentence still reads "Maximum key lifetime is N days"; the code and status do not move.
- **Field help** (`@objectstack/platform-objects`, `sys_organization`, `sys_business_unit`, `sys_work_calendar`): the timezone help names Setup → Company Settings → Language & Region → Default timezone (was Settings → Localization), the organization name help names Setup → Company Settings → Branding (was Settings → Branding), and the retired multi-factor flag names Setup → Login & Security → Access policy (was Settings → Access policy). The ten translated object bundles carry the same paths in each language's own Setup labels, as do their API-key help texts.
- **Two-factor enrollment** (`@object-ui/i18n`, en, zh-Hans, zh-Hant): an administrator turns two-factor on under Setup → Login & Security → Sign-in Methods, was Setup → Authentication.

Only text changes; no accepted value, code or status moves.
