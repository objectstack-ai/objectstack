---
'@objectstack/plugin-auth': patch
---

fix(plugin-auth): the development admin seed no longer stores the host's time zone and currency as the organization's settings

Clause-②: no
Metadata-protocol: none

On a development boot (`NODE_ENV=development`, `os dev`), the admin seed used to write two `localization` settings for the organization its admin lands in: `timezone` from the server host's zone, and `currency` from the host's POSIX locale (`LC_ALL`, `LC_MONETARY`, `LANG`). Both were stored as ordinary organization (`tenant`) rows, so the console read them as an administrator's choice. When the server ran somewhere other than the browser (a container, a remote development box), the first-run checklist showed the host's value, for example `UTC` for a browser in Asia/Shanghai, and offered nothing.

The seed now writes neither (ruling record 7359875657). A fresh development database starts like a fresh production one: `timezone` reads the platform default with source `default`, `currency` holds no stored row, and the first-run checklist offers the browser's zone and currency until an administrator saves them. Until that save, times are UTC and code-less amounts carry no currency symbol, as on a production organization before the same save.

Not changed: an organization created through the API still takes its creator's currency (their stored language, else the request's `Accept-Language`), and a value already stored is never overwritten.

To keep a fixed zone or currency on a development boot, pin it in the environment (`OS_LOCALIZATION_TIMEZONE`, `OS_LOCALIZATION_CURRENCY`) or save it once under Setup → Localization.
