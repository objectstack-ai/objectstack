---
'@object-ui/app-shell': patch
'@object-ui/i18n': patch
---

feat(ui): Setup's access overview speaks every console language

Clause-②: yes (widening)
Metadata-protocol: none

The Access Overview page in Setup, its line about upgrade notices, the dialog that checks whether someone can access an object, the dialog that changes who sees records by default, and the list of who a save really affects answered in English to everyone whose console is not in Chinese. They now speak all eleven console languages, with counted people and objects in the plural form each language needs, and names that keep their place inside an Arabic sentence. The same list in the save dialogs of a position's page follows the page's language too. In English, the names of the folded system objects are separated by a comma instead of a Chinese mark. In Chinese, the three sentences about opening records to more members say 全部记录 instead of repeating the object's name. On a phone, the button that checks someone's access stands below the page's title, and the titles of these dialogs keep clear of the close button.

On the Upgrade Notices page, the sentence about apps whose added permission sets only the upgrade plan lists now fits one app or several in German, Spanish, French, Portuguese and Russian.

The words are a new group of the namespace `@object-ui/i18n/namespaces/setup-access`, `setupAccess.accessOverview`, loaded when a page opens and not with the console's first download.

The Studio namespace (`@object-ui/i18n/namespaces/studio`) loses `engine.setup.accessDirectory.notAllowed`, released in 19.0.0, from both locales it ships: en, zh. No code reads it. If a deployment overrides it, that override no longer applies: move the text to `setupAccess.directory.notAllowed`, the key the page reads now.

Still in English outside Chinese: one permission set's page (with the same list and the same banner) and the datasource pages in Setup.
