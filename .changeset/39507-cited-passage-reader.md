---
'@object-ui/plugin-chatbot': patch
'@object-ui/app-shell': patch
'@object-ui/i18n': patch
---

feat(console): a cited passage opens where the answer quotes it, in a body reader beside the conversation

Clause-②: yes (widening)
Metadata-protocol: none

Who sees it: anyone reading an AI answer that cites records (ADR-0160 D9, as amended for objectstack-ai/objectstack#39505).

- **The passages the answer quotes are the links.** `CitedAnswer` (`@object-ui/plugin-chatbot`) marks, once the answer has finished, each passage of the answer that quotes a verified citation, whole or as an excerpt inside quotation marks, with a dotted underline; a click opens that citation's record at the passage, through the host's `onOpenRecord`, which now also receives `quote`, `context` and `siblingQuotes` (the answer's other passages of the same record). A citation the answer does not quote is listed as a chip under it, as before, unless the host passes the new `citationList: 'none'`. A turn's citations are drawn once, under its answer, also after a reload (read back off the `cite_records` result when the stored turn carries no part).
- **Passages the turn did not cite are found too.** The model does not always hand over every passage it quotes. A host that can read records passes the new `locateQuotes` (`ChatPane` passes the body reader's): the quoted pieces of a turn's answer that no citation covers are looked up, as the signed-in user, in the bodies of the records the answer links to (its 出处), and a piece one of them holds is drawn as a citation of that record. An ellipsis, or the `｜` of a quoted table row, splits a quote into pieces; the block quoting the most of a passage is the one marked; a diagram's labels are not quotes. A record link in the answer opens its record with every passage of it the answer cites.
- **The body reader.** `RecordReaderDrawer` (`@object-ui/app-shell`) shows the record's body alone, the field its context pack declares as `body` (else a long-text field that holds the passage), scrolls smoothly to the passage and marks it, and marks the answer's other passages of that record lightly; its inner edge resizes it (remembered per browser, at most 85% of the window), and it closes when the page changes. `ChatDockConversation` takes `recordReaderSide`: the `ai:chat` page opens it on the right, the assistant drawer's rail on the left (the right in its full window), the phone sheet not at all. `ChatPane` opens a record in it only for a cited open; every other record link opens as before.
- `@object-ui/i18n`: `chatbot.recordReader.*` and `chatbot.toolCalls.cite_records` in every pack.
