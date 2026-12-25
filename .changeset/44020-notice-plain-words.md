---
'@objectstack/plugin-audit': patch
'@objectstack/spec': patch
'@object-ui/plugin-detail': patch
---

fix(plugin-audit): a mention or reply notice shows the comment in plain words

Clause-②: yes (widening)
Metadata-protocol: none

The notice for a mention, and the one for a reply, copied the comment as it was typed, so the bell, the inbox and the e-mail showed its asterisks, dashes and backticks. They now carry the words the comment shows on the record: bold, italic and code without their marks, a list line with a bullet. What the comment shows as typed stays as typed: a tag, a link, a check box, a quote mark, a heading mark. A notice bounds its input before it reads it: it reads the first 4,000 characters of the comment and carries the first 240 of the words. A comment that holds no words, such as an empty code block, is carried as typed, so a notice is not empty.

New exports on `@objectstack/spec/data` and `@objectstack/spec/browser-safe`: `readCommentBlocks`, `readCommentInline`, `commentPlainText` and `commentLine`, with the types `CommentBlock` and `CommentInlineNode`. They are the reading the console already drew a comment from, moved out of `@object-ui/plugin-detail`, so a comment and its notice are read one way. The console draws a comment as before.

Notices already sent keep the text they were stored with.
