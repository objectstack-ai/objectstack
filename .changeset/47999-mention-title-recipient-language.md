---
'@objectstack/plugin-audit': patch
---

fix(plugin-audit): an @mention or a comment reply is announced in the language the recipient chose

The title of a mention or reply notification, in the inbox and as the e-mail subject, was written in the organization's language for everyone. It is now sent with its catalog key, so the messaging service renders it per recipient: in the person's own language (`sys_user.locale`), else in the organization's (the Localization setting when somebody set it, else the app's `i18n.defaultLocale`), as before. Two people named in one comment each read their own language.

A host that passes `AuditPluginOptions.getLocale` keeps the last word: where its resolver answers, the title is in that language.

Clause-②: no

Metadata-protocol: none
