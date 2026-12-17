---
"@objectstack/skills": patch
---

docs(skills): the AI skill's agent page says what a background run needs and how a skipped run reads

Clause-②: no

Metadata-protocol: none

`skills/objectstack-ai/references/agents.md` taught an agent's record `trigger` but not what makes a triggered run happen, so an author following it got runs that never started and no pointer to why. The page now says that, where the host serves `GET` / `PUT /api/v1/ai/agents/:agentName/background`, an organization administrator binds an AI service account (kind `agent`, never a person) on the agent's **Background** tab in Studio and turns background runs on; the switch starts off, a save made while it is off never runs, and the binding grants nothing. `notRunningReason` names the first blocker from a closed list in fixing order: `not_configured` also where the route is not served, `no_trigger` also when no trigger is published, and `free_plan` and `no_seat` only on a host that has plans and seats. The `access` / `permissions` bullet now says a triggered run acts as "the AI service account bound to the agent", leaving who binds it to the new bullet.

It also says how the Runs tab reads a background run: its `trigger` is `record_create` or `record_update`; a run a check stopped is `skipped`, called no model and carries a `skipReason`; and a run a chain bound stopped (`same_agent`, `chain_cap`, `rate`) carries a `chainRootRunId` that names the chain's first run. Nothing an author can write changes.
