---
'@objectstack/service-settings': patch
'@object-ui/i18n': patch
'@object-ui/console': patch
---

fix(settings): plain phone help, full-width punctuation in the Chinese settings pages, and a translated page for a settings address that does not exist

Clause-②: yes (widening)
Metadata-protocol: none

Three things a Chinese administrator met on the settings pages of a fresh instance:

- **Company phone help.** It opened with "E.164 recommended" although the field takes any text. It now says what the field is, that any format is accepted, and recommends the country code with an example, naming E.164 after that. In the manifest and all 11 settings packs.
- **Chinese punctuation.** The Simplified and Traditional Chinese settings packs used half-width commas, colons, semicolons, brackets and quotes inside Chinese sentences. They now use the full-width forms. Examples, codes and option labels such as `(UTC+08) 上海` are unchanged, and no wording changed.
- **A settings address that names no page.** Opening `/system/settings/organization` (or any other mistyped address) printed the server's English diagnostic, `No settings manifest registered for namespace 'organization'.` The console now shows a card in the reader's language saying no settings page has that name, with a way back. It reads the `404 UNKNOWN_NAMESPACE` answer by its status and code; any other failure still shows the server's sentence. New keys `console.settingsView.notFoundTitle` and `console.settingsView.notFoundBody` in every console language.
