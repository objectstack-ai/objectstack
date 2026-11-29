---
'@object-ui/plugin-chatbot': patch
---

fix(plugin-chatbot): a restored chat approval card whose action was approved, executed, failed or held elsewhere shows that outcome instead of Approve and Reject

Clause-②: no
Metadata-protocol: none

A chat approval card restored from a saved conversation now reads every settled row the way the card reads the same outcome after its own press, with no buttons: an `executed` row reads "Approved — action executed.", a `held` row reads "Waiting for approval", a `failed` row reads the row's `error` (or "Action approved but execution failed."), and an `approved` row with no outcome recorded yet reads "Approving…", never as a write that happened. A lapsed row still reads "Expired" and a row a person rejected still reads as that rejection; a row still `pending`, or a read that gets no answer, keeps the buttons; a decision made on the card meanwhile is never overwritten.

The row reads are bounded per conversation: `useHitlInChat` reads the first awaiting card's row by id (`GET …/pending-actions/:id`), then the other cards' rows through one list read filtered to that row's `conversation_id` (`GET …/pending-actions?conversationId=…`, the filter the AI Approvals inbox sends). A card the list does not answer falls back to its own item read. A host whose tests script `fetch` in call order sees, for a conversation with two or more awaiting cards, the item read of the first card followed by one list read.
