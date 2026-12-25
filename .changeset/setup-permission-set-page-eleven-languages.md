---
'@object-ui/app-shell': patch
'@object-ui/i18n': patch
---

feat(ui): one permission set's page in Setup speaks every console language

Clause-②: yes (widening)
Metadata-protocol: none

A permission set's own page in Setup answered in English to everyone whose console is not in Chinese: its tabs, the save bar, the adjustment of an app's permission set with its comparison, save and restore dialogs, the change log, the personal exceptions, and the list of who a save really affects. They now speak all eleven console languages, with counted people, positions and settings in the plural form each language needs. In Arabic, names keep their place inside a sentence, a description reads in its own direction, and an arrow between an old and a new value points the reading way. On a phone, the titles of these dialogs keep clear of the close button, and the line above the save buttons takes the full width.

In English, the dialog that restores everything to the app default quotes the settings it lists with English quotation marks instead of Chinese ones. When a save is refused because the server does not enforce a record scope, English and Chinese say "system" (系统) where they said "environment" (环境), as the rest of the console does.

The words join the group `setupAccess.permissionSets` of the namespace `@object-ui/i18n/namespaces/setup-access`, loaded when a page opens and not with the console's first download. The permission set pages in Studio keep their two languages.

Still in English outside Chinese: the datasource pages in Setup, and the dialog that creates a package, which Studio shares.
