---
'@objectstack/spec': patch
---

fix(spec): reading a long markdown, HTML or comment text as plain text takes time in line with its length

Clause-②: no
Metadata-protocol: none

- **A long value reads in time linear in its length**, on every face that shows a `markdown`, `html` or `richtext` value as plain text (`markdownToPlainText`, `htmlToPlainText`, `fieldValuePlainText`) and wherever a comment is read (`readCommentInline`, `commentPlainText`, `commentLine`). Ordinary text reads as before.
- **Nested marks and lists stop at a fixed depth.** Bold and italic marks in a comment nest eight deep, and a deeper one stays text. The items of a nested HTML list are indented up to 16 levels, and a deeper item keeps that indent.
- **A line that opens with a code span of three backticks is text.** It was taken for the start of a code block, so the line was dropped and the lines after it kept their formatting marks. As CommonMark says, a backtick fence holds no backtick after its opening run.
