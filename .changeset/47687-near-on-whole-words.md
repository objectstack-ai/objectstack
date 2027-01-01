---
'@objectstack/service-analytics': patch
---

Clause-②: no
Metadata-protocol: none

`list_datasets` no longer offers a metric because the letters of its name turn up inside another word. Asked for "accounts receivable", an assistant was offered a metric labelled "Counts"; asked for "still to deliver", it was offered every metric with "still" in its name, and it then asked the person about something unrelated.

- In languages that put spaces between words, a term and a metric's name, label or synonym are near only on whole words. "orders" is still near "sales orders", and a plain plural still counts: "booking total" still offers a metric with the synonym "bookings".
- Chinese, Japanese, Korean and Thai answer as before: 金额 is near 合同金额, also inside a mixed text such as "Q3 合同金额".
- A phrase of which only a word such as "still" is left is offered nothing. The assistant answers it from the records and says so.
- Another form of a word is no longer near: "approve" does not offer "Approved amount". If people ask with such a word, add it to the metric's `synonyms`.

What counts as a match is unchanged.
