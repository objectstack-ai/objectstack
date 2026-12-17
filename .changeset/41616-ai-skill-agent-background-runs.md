---
"@objectstack/skills": patch
---

docs(skills): the AI skill's agent page says what a background run needs and how a skipped run reads

Clause-②: no

Metadata-protocol: none

`skills/objectstack-ai/references/agents.md` taught an agent's record `trigger` but not what makes a triggered run happen, so an author following it got runs that never started and no pointer to why. The page now says that on the agent's **Background** tab in Studio an organization administrator binds an AI service account (a user of kind `agent`; a person is refused) and turns background runs on; the switch starts off, a save made while it is off never runs, and the binding grants nothing. `GET /api/v1/ai/agents/:agentName/background` names the first blocker as `notRunningReason`, from a closed list in fixing order; the open edition answers `not_configured`, and `free_plan` and `no_seat` are the host's.

It also says how the Runs tab reads a background run: `trigger` is `record_create` or `record_update`, and a run a check stopped is `skipped` with a `skipReason` and called no model. A save that a chain bound stops is listed as such a skipped run (`same_agent`, `chain_cap`, `rate`), whose `chainRootRunId` names the chain's first run. Nothing an author can write changes.
