---
'@object-ui/react': patch
'@object-ui/i18n': patch
---

fix(ui): a page block whose API read is refused tells the person why, in their language

Clause-②: yes (widening)
Metadata-protocol: none

A block with an API data source (`dataSource.read.url`) whose read failed used to show the English line `GET <url> answered <status>.` under its title. It now shows the sentence the server marked for the person (`userMessage`), word for word. Without one it says, in the language of the page, that the person is signed out (401), has no permission (403), that the data does not exist or is not open to them (404, 410), or that it cannot be reached right now (no answer, 408, 429, 5xx). Any other failure shows the title alone. The dash of `face: 'quiet'` carries the same text.

The line that names the endpoint and its status is now a `console.warn`, and the page editor and other preview surfaces still draw it after the sentence.

New public surface in `@object-ui/react`: `useElementApiDataSource` answers `failure` (`ElementApiFailure`: a `kind` and the server's `userMessage`) beside `error`, and a rejection of `readElementApi` carries the answer's status as `httpStatus`. `error`, and the `message` handed to a block in `elementApiPending`, stay the developer's line.
