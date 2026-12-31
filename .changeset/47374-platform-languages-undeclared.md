---
'@objectstack/rest': patch
'@objectstack/metadata-protocol': patch
'@objectstack/spec': patch
'@object-ui/app-shell': patch
---

fix(i18n): the platform's menus and system fields read in the person's language, whatever languages the project declares

Clause-②: yes
Metadata-protocol: none

- In a project whose `i18n.supportedLocales` leaves a language out, a person who picked that language read the Setup, Account and Workbench menus, the platform's objects and the metadata forms in English, although their translations ship and are loaded. A `/meta` read now serves them in every platform language.
- A reader of Traditional Chinese in a project that declares Simplified Chinese gets the platform's text in Traditional Chinese.
- The system fields (Owner, Created At and the others) have a label and a description in all eleven platform languages. Seven had none and read in English: Traditional Chinese, Arabic, French, Brazilian Portuguese, Russian, German and Korean.
- The project's own objects, views and apps are served as before, and `GET /i18n/locales` still answers the declared languages.
- A platform object saved from a session in one of these languages stores its source text, not the translation.
