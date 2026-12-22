---
"@objectstack/skills": patch
---

docs(skills): the AI skill's agent page says what happens to an agent's `access` and `permissions`

Clause-②: no

Metadata-protocol: none

`skills/objectstack-ai/references/agents.md` listed `access` and `permissions` among the keys refused on a package's agent under `agent-authoring-withdrawn`. Since both keys were retired from the agent, that rule no longer judges them. The page now says that both are removed in 19.1.0, that the parse refuses each with its own message, that `os migrate meta --from 19.0 --write` deletes them, and that a package whose `engines.protocol` floor is below 19.1.0 still installs with both deleted from its top-level `agents`. An agent acts as the person who runs it, under that person's permission sets.
