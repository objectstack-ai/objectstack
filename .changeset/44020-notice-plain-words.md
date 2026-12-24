---
'@objectstack/plugin-audit': patch
'@objectstack/spec': patch
---

fix(plugin-audit): a mention or reply notice shows the comment in plain words

Clause-②: no
Metadata-protocol: none

The notice for a mention, and the one for a reply, copied the comment as it was typed, so the bell, the inbox and the e-mail showed its asterisks, dashes and backticks. They now carry the words: bold, italic and code without their marks, a list line with a bullet, a link by its text. A tag typed in a comment stays text, as it does in the comment itself. The text is cut to 240 characters after the marks are gone, so a cut leaves no half mark, and never splits an emoji's character pair.

`markdownToPlainText` in `@objectstack/spec/data` no longer takes a line that opens with a triple-backtick code span, such as ```` ```npm install``` fails ````, for a code fence. It dropped that line; it now reads as `npm install fails`. The change line of a `markdown` field reads the same way.

Notices already sent keep the text they were stored with.
