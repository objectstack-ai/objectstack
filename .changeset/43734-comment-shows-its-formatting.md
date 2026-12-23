---
'@object-ui/plugin-detail': patch
---

fix(comments): a sent comment shows the formatting its preview showed

Clause-②: no
Metadata-protocol: none

A comment written with bold, italic, a list or code showed its asterisks, dashes and backticks once it was sent, although the preview in the comment box drew them. The comment and its preview now go through one formatter, so they look the same: in a record's comment panel, on the phone's comment page, in the record's activity (comments, replies and the one-line panel) and on the comment cards beside a list. A mention of a person the page knows is drawn as a chip.

- A comment is still text: a tag or a script in it shows as it was typed, and links and images are not read.
- Asterisks that are not a mark stay: `2 * 3 * 4` and `*.ts and *.tsx` read as written, in the preview too.
- Bold and Italic keep a space at the end of the selection outside the mark, so a word picked with a double click is formatted.
- An `@` right after a bracket or a Chinese character starts a mention; one inside an e-mail address does not, in the preview too.
