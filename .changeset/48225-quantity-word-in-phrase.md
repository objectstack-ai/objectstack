---
'@objectstack/service-analytics': patch
'@objectstack/mcp': patch
'@objectstack/skills': patch
---

Clause-②: yes
Metadata-protocol: none

A question with 多少 in the middle of a phrase now reaches the metric whose declared word is the same apart from it. With a metric that declares the synonym 欠供应商的货款, an assistant that asked `list_datasets` for 欠供应商多少货款 was told that nothing matched, and the person got a figure worked out from the records, or a question back.

- A term that equals no name, label or synonym in any listed dataset is compared once more with 多少 and 的 left out on both sides. If it is then equal to one metric, that metric answers; if it is equal to several, the person is asked which one.
- The possible readings offered for a question back leave out the same two words, so 多少货款 is asked about as 货款 is. Before, it was offered nothing.
- A term that equals a declared word as written is answered as before. No other word is left out: 欠供应商几笔货款 is not a match, and neither is a term that only contains a declared word. If people ask with other words, add them to the metric's `synonyms`.
- The server instructions, the description of `list_datasets`, the note it answers with and the `objectstack-ask` skill now tell an assistant to send such a phrase in one piece: 欠供应商多少货款, not 货款.
- A term that still matches nothing and carries 多少 is no longer sent straight to the records. The note first has the assistant look up the word before 多少 (开票 for 开票了多少), or check that no word of the phrase was left out.
