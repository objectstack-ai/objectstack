---
'@object-ui/app-shell': patch
'@object-ui/i18n': patch
---

fix(console): the section headings of an app show in the reader's language right after it is installed or updated

Clause-②: no
Metadata-protocol: none

- After an app was installed or updated, the section headings of its forms and record pages stayed in the language the app was written in until the page was reloaded. The console now reads the app's translations again when it refreshes its metadata.
- In `@object-ui/i18n`, `useReloadAppTranslations` also makes every other language already read be read again on the next switch to it.
