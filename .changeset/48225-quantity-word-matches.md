---
'@objectstack/service-analytics': patch
'@objectstack/spec': patch
---

Clause-②: yes
Metadata-protocol: none

A term with 多少 in the middle of a phrase now reaches the metric whose declared word is the same apart from it. With a metric that declares the synonym 欠供应商的货款, `list_datasets` answered the term 欠供应商多少货款 with no match, and the person got a figure worked out from the records, or a question back.

- A term that equals no name, label or synonym in any listed dataset is compared once more with 多少 and 的 left out on both sides. If it is then equal to one metric, that metric answers; if it is equal to several, the person is asked which one.
- A term with 多少 asks for a number. If it is then equal only to dimensions, it is no match, and the possible readings are offered: 多少客户 is offered the metric 客户数 beside the dimension 客户.
- The possible readings offered for a question back leave out the same two words, so 多少货款 is asked about as 货款 is. Before, it was offered nothing.
- A term that equals a declared word as written is answered as before. No other word is left out: 欠供应商几笔货款 is not a match, and neither is a term that only contains a declared word. If people ask with other words, add them to the metric's `synonyms`.
- The exported `matchDatasetTerms` makes the second comparison too, over the one dataset it is given. Called dataset by dataset, it can give a match that `list_datasets` does not, when another dataset holds the exact word.
- `@objectstack/spec` states the second comparison in the descriptions of the `list_datasets` answer. No shape changes.
