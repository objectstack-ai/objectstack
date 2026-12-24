---
'@objectstack/spec': patch
'@object-ui/app-shell': patch
'@object-ui/i18n': patch
---

feat(spec): the agent run record names a run skipped at the AI employee's own monthly credit limit

Clause-②: yes (widening)
Metadata-protocol: none

`AiAgentRunSkipReasonSchema` (the closed set a skipped background run names its reason from) gains one word, and `AiAgentBatchProblemReasonSchema`, which is built from it, gains it too:

- `agent_credit_limit`: this agent has used the credits an administrator allows it in the current billing period. It is not `budget_exhausted`, which is the organization's AI budget, nor `agent_run_cap`, which is the host's cap on a number of runs.

The agent's runs list in Studio shows a sentence for it, in English and Chinese. Before, such a run read "Skipped" with no reason, so an administrator could not tell that the limit they set had stopped it.

A reader that switches over the skip reasons exhaustively must handle the new value. A reader that parses runs with an older copy of the schema refuses a run that carries it, so a producer sends the word only to readers on this version or later. A producer that never records it is unaffected.
