---
'@objectstack/spec': minor
'@objectstack/cli': patch
'@object-ui/app-shell': patch
'@object-ui/i18n': patch
---

feat: the release notes of an app have a part for administrators and a part for developers, each in the reader's language

Clause-②: yes (widening)
Metadata-protocol: added

- On an app's page in the Console, the notes of a version can show two parts: what an administrator must know, and what a developer must do. Each part is in the reader's language. When the publisher did not write that language, the page shows English and names the languages there are. Notes written as one text look as before.
- An app author writes the parts in one Markdown file and names it in `releaseNotesPath` of `objectstack.manifest.json`. `--note` still works and wins. The marketplace handbook shows the form.
- `os package publish` and `os validate` check the notes: an empty part, an unknown part or language, a part written twice and a hidden text never closed are refused, and a command in the administrators' part is a warning.
- New in `@objectstack/spec/marketplace`: `readReleaseNotes(text)`, the one reader of the two parts, for the CLI, the Console and an app's own release script.
