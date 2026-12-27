---
'@object-ui/app-shell': patch
'@object-ui/i18n': patch
---

fix(i18n): the calendar subscription dialog names the Account page as the menu does

Clause-②: no
Metadata-protocol: none

The "Subscribe to calendar" dialog tells a person where to reset a lost link. In five languages it used names the menu does not show. It now says what the menu says:

- French: "Compte → Abonnements d’agenda"
- Japanese: 「アカウント → カレンダー購読」
- Russian: "Учётная запись → Подписки на календарь"
- Traditional Chinese: 「帳戶 → 行事曆訂閱」
- English: "Account → Calendar Subscriptions" (the menu's capitals)

The other six languages already agreed with the menu.
