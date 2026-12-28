---
"@objectstack/platform-objects": patch
"@objectstack/metadata-core": patch
"@objectstack/spec": patch
"@objectstack/plugin-audit": patch
"@objectstack/plugin-auth": patch
"@objectstack/plugin-security": patch
"@objectstack/plugin-sharing": patch
"@objectstack/service-automation": patch
"@objectstack/service-messaging": patch
"@objectstack/service-storage": patch
"@objectstack/cloud-connection": patch
---

fix(i18n): the help of 84 system fields says in words what the field means, in all eleven languages

Clause-②: no
Metadata-protocol: none

Many help texts in Setup named a database column or an internal object, such as `value_enc` or `sys_secret`, or left an English phrase in the middle of a Chinese sentence. They now describe the field in plain words and name other fields, settings and permission sets by the label shown on screen. This covers settings, secrets, sessions, OAuth clients, data migrations, e-mail, attachments, the recycle bin, the activity feed and the sync history.

A few texts still carry a value, because you type it or see it in that very field: the working-hours format of a work calendar, the commands and environment variables an administrator runs or sets, the OAuth sign-in methods, the codes in the Revoke Reason column (each now next to its meaning), and the results of a sync run.

Only help texts changed. No field, value or behavior is different, and there is nothing to do when you upgrade.
