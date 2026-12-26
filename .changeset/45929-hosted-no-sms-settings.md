---
'@objectstack/service-settings': patch
'@objectstack/platform-objects': patch
---

fix(service-settings): a cloud-managed environment no longer offers the text message settings

Clause-②: no
Metadata-protocol: none

A cloud-managed environment (`OS_CLOUD_MANAGED=1`) sends no text messages, but Setup showed the SMS Channel page and its test said the configuration looked valid. The Setup entry is no longer drawn there, the `sms` settings are left out of `GET /api/settings`, and a read, a write or the test action of `sms` answers `404 UNKNOWN_NAMESPACE`. A self-hosted deployment is unchanged.
