---
'@objectstack/types': patch
'@objectstack/objectql': patch
'@objectstack/rest': patch
'@objectstack/runtime': patch
'@objectstack/service-analytics': patch
'@objectstack/service-automation': patch
'@objectstack/service-knowledge': patch
'@objectstack/service-messaging': patch
'@objectstack/service-settings': patch
'@objectstack/service-storage': patch
'@objectstack/plugin-approvals': patch
'@objectstack/plugin-audit': patch
'@objectstack/plugin-email': patch
'@objectstack/plugin-security': patch
'@objectstack/platform-objects': patch
---

fix(i18n): mails, notifications, approvals, activity and refusals name the platform's objects in the reader's language, whatever languages the project declares

Clause-②: yes
Metadata-protocol: none

In a project whose `i18n.supportedLocales` leaves a language out, the menus and pages of the platform already read in the language a person picked. The sentences about the same records did not: a German reader of a project that declares English read English names, and a Traditional Chinese reader of a project that declares Simplified Chinese read Simplified ones.

- A mail, a notification, an approval, an activity line, a refused write, a formula's `label()`, the currency lock, the upload page, the share page and the knowledge source list now name the platform's objects, fields, options, permission sets and positions in the reader's language.
- A sentence the platform ships in Traditional Chinese reaches a Traditional Chinese reader of a project that declares Simplified Chinese. Where only the project's Simplified text exists, they read that, as before. So a sentence the project reworded in Simplified Chinese alone no longer replaces the platform's Traditional one for them: reword it in `zh-Hant` too.
- The names of a package that declares `i18n` stay in the languages it declares.
- A package that declares no `i18n` and ships a Simplified Chinese translation of its own is named to a Traditional Chinese reader as the screen names it: its Traditional translation, else the text as written.
- German: the field that says who created an import job or a file is "Erstellt von", the words the platform uses for it everywhere else.

`@objectstack/types` exports `readerTranslation`, `readerTranslationTables`, `itemTranslationTable`, `readerLocale`, `readerLocaleAmong`, `readerTextLocale` and `readerText`. Code that names metadata to a person asks them instead of building a table from `getLocales()`.
