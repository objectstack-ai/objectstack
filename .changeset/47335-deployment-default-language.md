---
'@objectstack/service-messaging': patch
'@objectstack/metadata-protocol': patch
'@objectstack/runtime': patch
---

fix(messaging, discovery): the Default language set in Setup → Company Settings → Language & Region applies to notifications and to discovery

Clause-②: no
Metadata-protocol: none

- A user who has picked no language of their own now gets notifications in the language chosen in Setup → Company Settings → Language & Region → Default language, on every channel. Before, only the app's own `i18n.defaultLocale` was read, so these users got English on most deployments.
- `GET /api/v1/discovery` and `/.well-known/objectstack` report the same language as `locale.default`.
- To choose the language from outside the app, set `OS_LOCALIZATION_LOCALE` (for example `zh-CN`). The variable already existed and now reaches both places. With neither set, the app's declared default answers as before, then `en`.
