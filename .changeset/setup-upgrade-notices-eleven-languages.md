---
'@object-ui/app-shell': patch
'@object-ui/i18n': patch
---

feat(ui): Setup's upgrade notices speak every console language

Clause-②: yes (widening)
Metadata-protocol: none

The Upgrade Notices page in Setup, its confirmation dialogs and the banner on a position's page answered in English to everyone whose console is not in Chinese. They now speak all eleven console languages, with counted notices and adjustments in the plural form each language needs, and names that keep their place inside an Arabic sentence. On a phone, a long dialog title keeps clear of the close button. The page that holds Positions and Permission Sets speaks them too, when it says what opening it needs and while it loads.

The dialog that deletes a position nobody holds now says that nobody in this organization holds it, in every language.

The words are two new groups of the namespace `@object-ui/i18n/namespaces/setup-access`, `setupAccess.upgradeNotices` and `setupAccess.directory`, loaded when a page opens and not with the console's first download.

Still in English outside Chinese: the access overview (with its line about upgrade notices), the permission-set pages (with the same banner) and the datasource pages in Setup.
