---
'@objectstack/spec': minor
---

feat(spec): the run routes of a customer-built agent, `POST /api/v1/ai/agents/:agentName/run` and `GET /api/v1/ai/agents/:agentName/runs`

Clause-②: yes
Metadata-protocol: added

ADR-0164 lets an administrator build an agent in their own package and run it from a test panel on the agent's page in Studio. `@objectstack/spec` now describes the two routes that panel calls (`api/ai-agent-run.zod.ts`). The routes are served by the AI service; an edition without one answers 501, as every `/api/v1/ai/**` route already does.

- **Run.** `AiAgentRunRequestSchema` takes `recordId` and a required `dryRun`; whether a run writes to a record is never defaulted. `version: 'draft'` runs the saved draft, and a draft run only takes `dryRun: true`: a run that writes is always a run of the published definition.
- **The run record.** `AiAgentRunSchema` says who ran which agent on which record, which definition ran, when, how it ended and what it did to the record (`written`, `preview`, `refused` or `none`). It carries no reply and no record content. The run answer (`AiAgentRunResponseSchema`) hands the reply to the person who ran it; the list (`AiAgentRunsResponseSchema`, `AiAgentRunsQuerySchema`) never does.
- **Refusals.** `AiAgentRunErrorSchema` uses standard codes and names each refusal in `details.reason`: a disabled agent, no saved draft, a draft naming a skill that does not resolve, a draft outside what publish allows, a record of another object. What a run does for an agent that declares no `writeBack` is not settled yet; the record's `field` is optional meanwhile, and stays optional if a run without one is allowed.

Nothing an author already writes in metadata changes; the new wire schemas add keys to the `api` authorable-surface shard, so this ships `minor`.
