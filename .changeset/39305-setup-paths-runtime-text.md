---
'@objectstack/spec': patch
'@objectstack/formula': patch
'@objectstack/objectql': patch
'@objectstack/platform-objects': patch
'@objectstack/plugin-auth': patch
'@objectstack/organizations': patch
'@objectstack/lint': patch
'@objectstack/cli': patch
'@objectstack/driver-odata': patch
---

fix: runtime messages and help text name the Setup path Setup shows

Clause-②: no
Metadata-protocol: none

Who sees it: an author reading a refusal or a lint finding, and an administrator reading a boot banner, a sign-in error or a field's help text. Setup was regrouped, and these messages still sent the reader to paths that no longer exist. Each now names the group and entry Setup shows:

- **File storage** (`@objectstack/spec` stack-key guidance for a top-level `storage` key, the `os serve` local-driver warning): Setup → Audit & Data → File Storage, was Setup → Settings → Storage.
- **SMS provider** (`@objectstack/spec` `sms` description, the phone-code refusal in `@objectstack/plugin-auth`): Setup → Notifications → SMS Channel, was Setup → Settings → SMS Delivery.
- **Default currency** (`@objectstack/formula` template refusal, `@objectstack/objectql` validation-message warning): Setup → Company Settings → Language & Region, was Setup → Localization.
- **API key lifetime** (help text on the API key and user expiry fields in `@objectstack/platform-objects`): Setup → Login & Security → Sign-in Methods → API keys, was Setup → Authentication → API keys.
- **Membership policy** (the `@objectstack/organizations` boot refusal): Setup → Login & Security → Sign-in Methods → Membership, was Setup → Authentication → Membership.
- **Connector credentials** (the `@objectstack/lint` stdio-credential finding, the `@objectstack/driver-odata` README): Setup → Integrations & Developer → Connector Credentials, was Setup → Connector credentials.

Only message text changes; no accepted value, code or status moves.
