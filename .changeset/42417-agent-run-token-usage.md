---
'@objectstack/spec': minor
---

feat(spec): an agent run record carries the run's token usage and AI credit cost

Clause-②: yes (widening)
Metadata-protocol: added

The agent run record (`AiAgentRunSchema`, served by the run and runs routes of a customer-built agent) accepts four optional counts, stamped by the producer (the AI service) when the run ends:

- `promptTokens`, `completionTokens`, `totalTokens`: non-negative integers, summed over every model call of the run. The names are the ones `TokenUsageSchema` already uses.
- `creditsUsed`: a non-negative number, the run's cost in AI credits, the unit the usage reading serves as `credits.usedThisMonth` (1 credit = $0.001, to three decimals).

Absent means not recorded (a run recorded before the counts, or a producer that does not stamp them), never zero: a reader shows it as not measured. A run record without them parses as before. The four keys enter the authorable surface of the run record (`api/AiAgentRun`), so the protocol kind is `added`.
