---
'@objectstack/spec': patch
'@object-ui/app-shell': patch
'@object-ui/i18n': patch
---

feat(spec): a failed agent run names how the model provider answered, and the runs panel says what to do next

Clause-②: yes
Metadata-protocol: none

`AiAgentRunFailureReasonSchema` gains four words for a failed model call: `model_key_invalid` (the provider refused the key, 401 or 403), `model_rate_limited` (a rate limit or a used-up quota, 429; providers answer both with the one status), `model_payment_required` (402) and `model_unavailable` (5xx, a dropped connection, a timeout). `model_failed` stays the word for a model failure none of them names. The hosted producer stamps the new words; a producer that does not is unaffected.

The agent's runs panel in Studio shows each new word as a sentence in English or Chinese that names the cause and the next step: check the key, try again later, or check the balance with the provider. A run recorded with `model_failed`, or with no word, reads as before, and a word this bundle does not know still shows the producer's `error.message`.

A reader that switches over the failure words exhaustively must handle the four new ones. A reader that parses runs with an older copy of the schema reads a run carrying one of them through its own unknown-word path.
