---
'@objectstack/spec': minor
'@object-ui/app-shell': patch
'@object-ui/i18n': patch
---

feat(spec): the customer agent run contract carries a host's allowance refusal when the weekly AI allowance is spent

Clause-②: yes
Metadata-protocol: added

The run routes of a customer agent (`POST /api/v1/ai/agents/:agentName/run`) can now answer the same refusal chat answers when the caller's AI allowance for the week is spent: a 429 with the host's own allowance code, the host's sentence in `message`, and `details: { messageEn, upgrade?, topUp?, resetsTonight?, resetsAt }`.

- **`AiAgentRunAllowanceDetailsSchema`** (new, `@objectstack/spec/api`): those details. `messageEn` and `resetsAt` (ISO 8601, UTC, `Z`: the moment the allowance frees up by itself) are required; the other three are optional booleans. A credit pack (`topUp`) or an upgrade (`upgrade`) can free the week sooner.
- **`makeAiAgentRunErrorSchema(allowanceCodes)`** (new): the run error with the host's allowance refusal beside the named ones. The host passes the codes its own error-code ledger registers, as with `makeApiErrorSchema`; a code that is neither the run contract's nor named there still fails the parse, and a named code is accepted only with the allowance details. A caller code that is empty, not SCREAMING_SNAKE_CASE, or already a run-contract or standard code throws when the schema is built. The host's codes are not written into the spec.
- **`AiAgentRunErrorSchema`** is unchanged: no host code and no allowance details parse with it.

A host that answers this refusal parses it in its tests with `makeAiAgentRunErrorSchema([...its allowance codes])`.

Studio's agent test panel shows such an answer as "Not run": the host's sentence (`message` in a Chinese UI, `details.messageEn` otherwise), when the allowance frees up by itself (from `resetsAt`), and that no usage was counted. As in chat, only a refusal with neither `topUp` nor `upgrade` keeps the run button off until `resetsAt`; with either, Run stays available (a retry against a still-spent week is refused before the model, at no cost). The panel cannot know a host's codes in advance, so it recognises the refusal by a 429 whose code is neither the run contract's nor a standard one and whose `details` read as the allowance details. Any other 429 still reads as "outcome unknown".

Nothing to migrate.
