---
'@objectstack/spec': patch
'@object-ui/app-shell': patch
'@object-ui/i18n': patch
---

feat(spec): the agent run record names five more skip reasons, and says when `startedBy` is absent

Clause-②: yes (widening)
Metadata-protocol: none

`AiAgentRunSkipReasonSchema` (the closed set a skipped background run names its reason from) gains five words:

- `condition_not_met`: the trigger's `condition` no longer held on the record when the queued run started.
- `field_locked`: the write-back field was read-only on that record when the run started (`readonly`, or `readonlyWhen`), so the write would have been refused.
- `expired`: the run was not started within the host's window after its save (a queue backlog, a republish or a sleep). The window is the host's.
- `agent_run_cap`: the host's cap on one agent's background runs across records, in a window, was reached. The window and the number are the host's. It is not `rate`, which stays ADR-0165 D6's bound 3 on one record.
- `web_search_unavailable`: the agent asks for web search and the host cannot provide it for this run. Why (no provider, a setting off, a model without it) is the host's.

`AiAgentRunSchema.startedBy` now says it is absent until the account was entered: a queued run, and a run skipped before the entrance (`no_account` among them). Before, it said "only on a run skipped with no_account", which a run skipped as `agent_inactive` already contradicted.

The agent's runs panel in Studio shows a sentence for each new word, in English and Chinese.

A reader that switches over the skip reasons exhaustively must handle the five new values; a producer that records none of them is unaffected.
