---
'@objectstack/spec': minor
'@object-ui/app-shell': minor
'@object-ui/i18n': minor
---

feat(ai): a customer agent's Background tab binds its AI service account, switches background runs on and off, and says why a run did not happen

Clause-②: yes
Metadata-protocol: added
Skills-docs: follow-up #41616 — skills/objectstack-ai/references/agents.md

**Contract (`@objectstack/spec/api`).** A new pair of routes, `GET` and `PUT /api/v1/ai/agents/:agentName/background` (`ai-agent-background.zod.ts`):

- `GET` answers `AiAgentBackgroundSchema`: the bound AI service account (or `null`) with its state (`ok`, `suspended`, `retired`, `no_seat`), owner and permission sets; the background switch with who changed it and when; `notRunningReason` when no background run would start now; the latest run, the count over the last 24 hours, and the latest refusal by the chain cap or the rate; `canChange`, the host's answer to whether the caller may change any of it; and optional `links` to the host's plan and seat pages.
- `notRunningReason`, in precedence order: `not_configured`, `free_plan`, `agent_disabled`, `agent_inactive`, `no_trigger`, `no_account`, `account_suspended`, `account_retired`, `no_seat`, `paused`.
- `PUT` takes a closed body, `{ accountId?, enabled? }`, with at least one of the two. Only an administrator of the agent's organization may send it; anyone else is refused 403 `PERMISSION_DENIED`. A refusal names its reason in `error.details.reason`: `account_not_found` (404), `account_not_agent` (422), `account_suspended` and `account_retired` (409), `free_plan` (409). Binding grants the account nothing.

The run record (`AiAgentRunSchema`) now says what started a run, `trigger` (`test_panel`, `record_create`, `record_update`; absent reads as `test_panel`), and has a `skipped` status for a background run a check stopped before the model was called, with `skipReason`: `no_account`, `account_suspended`, `account_retired`, `agent_disabled`, `agent_inactive`, `agent_changed`, `paused`, `record_not_readable`, `same_agent`, `chain_cap`, `rate`, `free_plan`, `no_seat`, `budget_exhausted` or `check_unavailable`. `chainRootRunId` names the first run of the chain a run belongs to. `startedBy` is now optional: a run skipped for `no_account` ran as nobody. The runs list query (`AiAgentRunsQuerySchema`, still closed) gains `trigger` (`background` or `test_panel`), `status`, `writeBack` and `chainRootRunId`, applied by the server before paging.

**Console.** The agent page has a fourth tab, Background, after Runs and shown to the same people. Its label reads "Not running" while no background run would start. The tab shows one status line for the reason with one next step (bind an account, resume, bind another account, manage seats, see plans, set it in the form), the account card with Change and a link to assign permissions, the switch, and the published trigger, marking a draft that changed it. When `canChange` is false the tab is read-only and says who can change it. The Runs list adds "Started by" and "Run as" columns, a Skipped status with its reason under the row, a chain-start link for a run the chain cap or the rate stopped, and Background and Skipped filter chips. Every chip, the existing ones included, is now the route's own filter.
