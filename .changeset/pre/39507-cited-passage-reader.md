---
'@object-ui/plugin-chatbot': patch
'@object-ui/app-shell': patch
'@object-ui/i18n': patch
---

**Shipped in 19.0.0-next.5**, whose CHANGELOG missed this entry; listed here one prerelease late.

feat(console): a cited passage opens where the answer quotes it, in a body reader beside the conversation

Clause-②: yes (widening)
Metadata-protocol: none

Who sees it: anyone reading an AI answer that cites records (ADR-0160 D9, as amended for objectstack-ai/objectstack#39505). What is drawn as a citation is the turn's verified list, no more and no fewer: a passage the answer quotes that the turn did not cite stays plain text.

- **The passages the answer quotes are the links** (`@object-ui/plugin-chatbot`, inside `ChatbotEnhanced`). Once the answer has finished, each passage of the answer that quotes a verified citation, whole or as an excerpt inside quotation marks, is underlined; a click opens that citation's record at the passage through the host's `onOpenRecord`, which now also receives `quote`, `context` and `siblingQuotes` (the answer's other cited passages of the same record). An ellipsis, or the `｜` of a quoted table row, splits an excerpt into pieces that each must be in the passage; the block quoting the most of a passage is the one marked. A record link in a cited answer opens its record with every passage of it the answer cites. A citation the answer does not quote is listed as a chip under it, as before. A turn's citations are drawn once, under its answer.
- **Citations survive a reload.** The chat (`@object-ui/plugin-chatbot`, internally) reads a stored message's verified list back off its last `cite_records` result when the message carries no citation part. The exported `hydratedMessagesToChatMessages` (`@object-ui/app-shell`) now moves a turn's `recordCitations` to the turn's last assistant message and removes them from the turn's earlier rows.
- **The body reader** (`@object-ui/app-shell`, internal to the console's chat). A cited open shows the record's body alone, beside the conversation: the field its context pack declares as `body` (else a long-text field that holds the passage), scrolled to the passage and marked, with the answer's other cited passages of that record marked lightly. Its inner edge resizes it (remembered per browser), and it closes when the page changes. The `ai:chat` page opens it on the right, the assistant drawer's rail on the left (the right in its full window); on a phone there is no reader. Only a cited open goes to the reader; every other record link and the `open_record` card open as before.
- `@object-ui/i18n`: `chatbot.recordReader.*` and `chatbot.toolCalls.cite_records` in every pack.
