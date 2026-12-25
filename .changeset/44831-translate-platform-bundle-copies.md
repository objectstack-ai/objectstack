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

The audit checkpoint, audit signing key and audit amendment objects were shown in English in every other language, and so were many fields of the sharing, approval, mailbox, security and webhook objects in most of them. Texts of the messaging and presence objects were shown in English in Japanese and Spanish, and a few of them in Simplified Chinese. The reason is that their translation files held copies of the English text. They are now translated into Simplified and Traditional Chinese, Japanese, Korean, German, French, Spanish, Brazilian Portuguese, Russian and Arabic.

In Traditional Chinese an AI agent is now called 智慧體 in every one of these texts, including the action that registers an AI service account.
