---
'@object-ui/app-shell': patch
'@object-ui/i18n': patch
---

feat(ui): Setup's positions pages speak every console language

Clause-②: yes (widening)
Metadata-protocol: none

The positions list in Setup, a position's page and its dialogs answered in English to everyone whose console is not in Chinese. They now speak all eleven console languages, with counted people, days and permission sets in the plural form each language needs. In Arabic, names and dates keep their place inside a sentence and the small arrows point the reading way. On a phone, the dialog that moves a member to another position no longer runs off the screen. The dialog that deletes a position nobody holds says so, instead of counting 0 people.

The words are a namespace of `@object-ui/i18n`, loaded when the page opens and not with the console's first download. The package gains three subpaths for it: `@object-ui/i18n/namespaces/setup-access`, `@object-ui/i18n/namespaces/setup-access/en` and `@object-ui/i18n/namespaces/setup-access/zh-Hans`. Studio keeps its two languages. The access overview, the permission-set pages and the upgrade notices in Setup still answer in English outside Chinese; they follow.
