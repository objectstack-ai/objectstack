---
'@object-ui/app-shell': patch
'@object-ui/i18n': patch
---

feat(ui): Setup's permission sets list speaks every console language

Clause-②: yes (widening)
Metadata-protocol: none

The Permission Sets list in Setup and its dialog for a new permission set answered in English to everyone whose console is not in Chinese. They now speak all eleven console languages. In Arabic, names keep their place inside a sentence, an app's own description reads in its own direction, and the name proposed for a copy holds no invisible mark. On a phone, the titles of the dialogs that create and edit a permission set keep clear of the close button.

On the pages of permission sets, English and Chinese now say "system" (系统) where they said "environment" (环境), as the rest of the console does. In German and Russian, the source of a position or a permission set your organization made is named as your organization, because the old word fitted only one of the two.

The words are a new group of the namespace `@object-ui/i18n/namespaces/setup-access`, `setupAccess.permissionSets`, loaded when a page opens and not with the console's first download.

Still in English outside Chinese: one permission set's own page, with its dialogs, and the datasource pages in Setup.
