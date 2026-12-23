---
'@object-ui/i18n': patch
'@object-ui/console': patch
---

fix(console): a default currency locked by use reads as locked on its own field, not only in the banner

Clause-②: yes (widening)
Metadata-protocol: none

Setup → Localization says "Default currency locked: USD" at the top while an exchange rate or a home-currency amount uses the currency, but the Default currency field did not say the same. Right after a currency was chosen, the field still looked editable, and an edit was refused only at Save. Once the server had recorded the currency in the database, the field was disabled but read "Locked by env", which names the wrong reason.

While the server says the currency is in use, the field is now disabled, carries a "Locked while in use" badge in the style of the environment one, offers no Reset, and points at the notice at the top of the page, in all 11 languages (two new keys in the published `@object-ui/i18n` pack, `inUseLockBadge` and `inUseLockNote`). It is editable again once nothing uses the currency, unless the server has already recorded it. Other settings on the page save as before while the lock is on. A pinned currency that the server has not recorded yet keeps its "Locked by env" badge. Nothing to migrate.
