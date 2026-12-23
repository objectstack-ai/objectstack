---
'@objectstack/spec': patch
---

docs(spec): the liveness ledger records an agent's `model.topP` as live

Clause-②: no
Metadata-protocol: none

The liveness ledger shipped with this package (`liveness/agent.json`) said that nothing reads an agent's `model.topP`. The cloud AI runtime applies it now, and the `model` row says so and where:

- It is sent beside the temperature on models that take a custom `top_p`, such as non-reasoning OpenAI models and Gemini.
- It is never sent on OpenAI reasoning models or adaptive-era Claude, which refuse a custom `top_p`.
- Older Claude models take one of the two. A declared temperature wins; a temperature that is only the schema default gives way to a declared `topP`, for an agent record stored without a `temperature` key. An agent declared through `defineStack` arrives with that default already written in, so there the temperature wins. Under extended thinking neither is sent.
- A value outside (0, 1] is dropped on every model.

The schema does not change: `topP` parses as before.
