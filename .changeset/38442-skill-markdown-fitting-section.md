---
'@objectstack/skills': patch
---

docs(skills): `objectstack-ai` teaches that a `markdown` section that fits `maxChars` is one passage

Clause-②: no
Metadata-protocol: none

`skills/objectstack-ai` § Knowledge Sources (RAG), the **Splitting (`split`)** block now follows the splitter:

- The `markdown` bullet says that a section that fits `maxChars` together with its heading path is one passage, and that a section that does not fit is cut as `recursive` cuts.
- The `minChars` sentence says that pieces shorter than `minChars` are merged in `recursive` text and in a `markdown` section that does not fit, and that a section that fits stays whole whatever `minChars` is. An author no longer sets `minChars` equal to `maxChars` to keep a short clause, or a table with its note, in one passage.

Cut in the same block, with no fact dropped: "For documents with headings" (the bullet's "one section per heading" says it), "once `split` is written" (the signature and the omitted-`split` clause say it) and "never truncated" (the `whole` bullet's "removed from the index and reported" says it).

The same block names the `knowledge.chunk_target` setting by its settings-page label "Longest passage", the label that setting takes in this release.
