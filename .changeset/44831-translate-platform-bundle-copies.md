---
'@objectstack/platform-objects': patch
'@objectstack/plugin-audit': patch
'@objectstack/plugin-approvals': patch
'@objectstack/plugin-security': patch
'@objectstack/plugin-sharing': patch
'@objectstack/plugin-webhooks': patch
'@objectstack/service-mailbox': patch
'@objectstack/service-messaging': patch
'@objectstack/service-realtime': patch
---

fix(i18n): the platform objects' names, fields, help texts and messages read in the reader's language

Clause-②: no
Metadata-protocol: none

The audit checkpoint, audit signing key and audit amendment objects, and many fields of the messaging, sharing, approval, mailbox, security, webhook and presence objects, were shown in English in every language, because their translation files held copies of the English text. They are now translated into Simplified and Traditional Chinese, Japanese, Korean, German, French, Spanish, Brazilian Portuguese, Russian and Arabic.

In Traditional Chinese an AI agent is now called 智慧體 in every one of these texts, including the action that registers an AI service account.
