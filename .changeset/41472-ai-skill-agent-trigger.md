---
"@objectstack/skills": patch
---

docs(skills): the AI skill's agent page teaches the agent `trigger` key

Clause-②: no

Metadata-protocol: none

`skills/objectstack-ai/references/agents.md` taught a package's own agent with no `trigger`, so an AI author never learned that a record save can start one. The page now teaches the key as the platform ships it: `trigger: { on, condition? }` starts a background run after a committed save of a record of the agent's `writeBack` object; `on` is `'create'`, `'update'` or `'write'`, with no `object` key, no `delete` and no schedule; `condition` is CEL over `record` and `previous`, a string or a `P` literal. A trigger with no `writeBack`, and a condition that is not valid CEL, are refused at build, publish and install (`agent-authoring-withdrawn`). An update that changed only the write-back field starts no run, and no other chain bound exists yet, so two agents triggered by updates of one object each need a condition the other's answer leaves false. The open edition saves a trigger and runs nothing: a host provides the runner.

The sentence "it acts as the person who runs it" now covers only a run a person starts: a triggered run acts as the AI service account its host binds to the agent, with that account's grants, never as whoever saved the record.

`SKILL.md` names the trigger in its pointer to the page. Nothing an author can write changes.
