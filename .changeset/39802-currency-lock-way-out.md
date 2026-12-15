---
'@objectstack/service-settings': patch
'@object-ui/i18n': patch
---

fix(settings): the default-currency lock says how to clear what holds it; two Traditional Chinese wording fixes

Clause-②: no
Metadata-protocol: none

- **Currency lock.** When exchange rates or an object's home-currency amount lock the default currency, the Localization page and the refused save said only that the lock lifts once neither exists. They now go on to say how to clear each kind of use that is present: exchange rates, sample rows included, are deleted under Currency & Units → Exchange Rates, and an object's home-currency amount is declared by the app that defines the object. This is in all eleven settings languages. What counts toward the lock is unchanged, and a currency pinned by the environment still names the pin.
- **Traditional Chinese.** The Cloudflare gateway help quotes `default` as 「default」, as the Simplified pack does. The "no such settings page" card asks the reader to check the 網址 (web address). The Simplified card now says 网址 as well.
