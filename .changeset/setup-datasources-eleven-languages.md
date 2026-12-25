---
'@object-ui/app-shell': patch
'@object-ui/i18n': patch
---

feat(ui): the Datasources page in Setup speaks every console language

Clause-②: yes (widening)
Metadata-protocol: none

The Datasources page in Setup answered in English to everyone whose console is not in Chinese: the list with its connection states, the form that connects a database with its three schema modes, the dialog that brings tables in as objects with the steps left after it, the question whose rows a table holds, the delete dialog and the messages. It now speaks all eleven console languages, with counted objects and columns in the plural form each language needs. In Arabic, names keep their place inside a sentence, and a path or a host reads from left to right in its box.

The box of a stored credential said "leave blank to keep" in English in every language, Chinese included; it follows the page now. In English, a table with one column says "1 col". On a phone, the buttons of a datasource stand below its name instead of over it, and the dialogs' titles keep clear of the close button. Where the buttons of the connection form do not fit one row, they take two.

On an Arabic Access Overview page, typing a letter in "View by position" finds the position again, also where two positions share a name.

The words are a new group of the namespace `@object-ui/i18n/namespaces/setup-access`, `setupAccess.datasources`, loaded when a page opens and not with the console's first download. Where Studio asks whose rows an imported table holds, it keeps its two languages.

No released key is removed. The 70 keys `engine.datasource.*` of the Studio namespace (`@object-ui/i18n/namespaces/studio`) that 19.0.0 released still answer, but the page does not read them any more. If a deployment overrides one, move the text to `setupAccess.datasources.*`, where the key has the same last part and a hole is written `{{name}}` instead of `{name}`. Three of them are counted there, so the text for several goes to `synced_other`, `createObjects_other` and `columnCount_other`, and the one for a single object from `syncedOne` and `createObjectsOne` to `synced_one` and `createObjects_one`. The page's Cancel and Close buttons read `setupAccess.datasources.cancel` and `setupAccess.datasources.close`; `engine.cancel` and `engine.close` still serve Studio.

Still in English outside Chinese in Setup: the dialog that creates a package, which Studio shares. The names and descriptions of a driver's settings come from the server and are not part of this change.
