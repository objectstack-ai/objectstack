---
'@object-ui/plugin-detail': patch
'@object-ui/i18n': patch
---

fix(plugin-detail): a related tab's Add (link existing) is not offered when the link cannot be saved, and a refused link says why in the reader's language

Clause-②: yes (widening) — `@object-ui/i18n` adds the key `detail.addRefusedApiMethod` in every locale pack; nothing removed or renamed
Metadata-protocol: none

Who sees it: anyone on a record page's related tab.

- **Add is withheld where the link would be refused.** The related tab's 「+ Add」 links existing records with one batch write (`POST /api/v1/batch`), which the server allows only when the object it writes serves the `bulk` operation as well as the write itself. When the server's effective operation set for that object leaves `bulk` out (an object whose `enable.apiMethods` does not list `'bulk'`), the tab no longer offers Add; it offers New where New is available. Add is also withheld when the child's relationship field is read-only (`readonly: true` or `uiReadonly: true`), because linking would write that field. An app no longer has to hide Add by hand. Objects with no `apiMethods`, and relationship fields that are not locked, keep Add as before.
- **A refused link reads in the reader's language.** When a link is still refused with `405 OBJECT_API_METHOD_NOT_ALLOWED`, the tab shows a sentence in the reader's language that names the object, says the app does not allow that kind of change, and says to ask an administrator. It no longer shows the API's English sentence. Any hint the app marked for the user (`userMessage`) follows the sentence.
