---
'@object-ui/console': patch
'@object-ui/i18n': patch
---

fix(console): the docs portal states a refused, missing or failed page in the session language (#44738)

Clause-②: yes (widening)
Metadata-protocol: none

These pages of the docs portal said the following in English whatever the session language was. They now follow the session language, in every built-in language pack:

- the reader (`/docs/BOOK/DOCUMENT`): the heading of a refused document, the heading and sentence of one that is not installed, and the heading of one that failed to load;
- a single name under the portal (`/docs/NAME`): the heading of a refusal, and the heading and sentence when no book or document has that name;
- a book's landing: the sentence of a book with no documents, and the heading and sentence of a book that is not installed.

The reason the server gives for a refusal or a failure is shown as served. When a failed load carries no reason, the reader and the "All documentation" page show the translated heading alone and no longer repeat it in English.

`@object-ui/i18n` gains seven keys under `help`: `docAccessDenied`, `docNotFoundTitle`, `docNotFoundDescription`, `bookNotFoundTitle`, `bookNotFoundDescription`, `bookOrDocNotFoundDescription` and `bookEmpty`.
