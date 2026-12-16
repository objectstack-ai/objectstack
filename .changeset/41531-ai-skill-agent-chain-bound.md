---
"@objectstack/skills": patch
---

docs(skills): the AI skill's agent page names the agent chain's bounds

Clause-②: no

Metadata-protocol: none

`skills/objectstack-ai/references/agents.md` said of an agent's record trigger that "no other chain bound exists yet", so an AI author was told that only a `condition` on each stops two agents on one object from starting each other without end. The platform bounds a chain now (ADR-0165 D6), and the page says what it ships: what a run writes, directly or through a hook, flow or approval step, does not start that agent again; it may start another agent, up to five runs in a chain; and a save that a bound stops is handed to the host as a refusal in place of a run. A decision that names a person (signed-in session or action link) ends the chain, so the count restarts; one made with an API key keeps it.

What still needs a `condition` stays on the page. The cap is per chain, and a person's edit starts a chain for each agent it triggers, so two agents whose triggers include updates of one object answer each other for up to ten runs on each edit; no bound in open code stops a chain that spreads across records (the rate on one record and any budget are the host's), so each needs a `condition` the other's answer leaves false.

"Every other key may be omitted" is cut from the page's **Required** line, which says it by listing the three required keys. Nothing an author can write changes.
