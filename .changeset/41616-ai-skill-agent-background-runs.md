---
"@objectstack/skills": patch
---

docs(skills): the AI skill's agent page says what a background run needs and how a skipped run reads

Clause-②: no

Metadata-protocol: none

`skills/objectstack-ai/references/agents.md` taught an agent's record `trigger` but not what makes a triggered run happen, so an author following it got runs that never started and no pointer to why. The page now says that on the agent's **Background** tab in Studio an organization administrator binds an AI service account (kind `agent`, never a person) and turns background runs on; the switch starts off, a save made while it is off never runs, and the binding grants nothing. The tab's route, `GET` / `PUT /api/v1/ai/agents/:agentName/background`, names the first blocker as `notRunningReason`, from a closed list in fixing order: `not_configured` where no runner is (the open edition), and `free_plan` and `no_seat` only on a host that has plans and seats.

It also says how the Runs tab reads a background run: its `trigger` is `record_create` or `record_update`; a run a check stopped is `skipped`, called no model and carries a `skipReason`; and a run a chain bound stopped (`same_agent`, `chain_cap`, `rate`) carries a `chainRootRunId` that names the chain's first run. Nothing an author can write changes.
