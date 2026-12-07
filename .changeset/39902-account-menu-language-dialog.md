---
'@object-ui/app-shell': minor
'@object-ui/console': minor
'@object-ui/i18n': patch
'@objectstack/platform-objects': minor
---

feat(console): the account menu's language becomes one row opening a language dialog, and browser preferences move to an Account Preferences page

Clause-②: no
Metadata-protocol: none

Who sees it: every signed-in person, in the account menu (the avatar at the foot of the sidebar, and the phone's top bar).

- **Before:** the account menu ended in a Preferences block: a theme toggle, a language globe with its own dropdown, and the in-app alert and desktop notification switches; on the desktop it also showed the product name with its Preview / Beta chip. The profile page carried a separate language card.
- **Now:** the menu has one 「Language」 row (icon and label, no current value) right after Connect an AI Assistant. Choosing it opens a language dialog: three columns from 768 px and one below, each language named in its own script with its English name underneath, the current language checked (a `zh-CN` session checks 简体中文). The order is fixed whatever the interface language: 简体中文, 繁體中文, English, 日本語, 한국어, then the rest by English name, Arabic last. With unsaved edits on the page, any pick asks first; Cancel keeps the language, the edits and the dialog. A pick closes the dialog and switches the interface.
- The Account app has a new **Preferences** page (`nav_account_preferences`, `account:preferences_card`) right after Profile. **This account**: the language, including "Use the deployment default", read-only with a reason where the administrator manages it. **This browser**: theme, in-app alerts and desktop notifications.
- The profile page no longer has a language card.
- The product name with its Preview / Beta chip moved to the help menu, still driven by the platform stage.
- The sign-in page's globe is unchanged, apart from listing languages in the same order.
- Every locale pack carries the new strings, and every Account app pack the Preferences label.
