---
'@object-ui/types': patch
'@object-ui/plugin-detail': patch
'@object-ui/react': patch
'@object-ui/app-shell': patch
'@object-ui/i18n': patch
---

fix(activity): the run an AI employee's write names is always readable in the record feed, and links to the agent's Runs tab for an author

Clause-②: yes (widening)
Metadata-protocol: none

A record's activity line for an AI employee's write reads 「AI 员工 工单摘要员（以 Dev Admin 身份） · 运行 run_…」. The run used to sit inside the actor text, which is cut at 40% of the line, so the run id was hidden on desktop and on a phone. The run is now its own piece after the actor. On a narrow line the actor is shortened first, so the run stays whole; only a run id longer than half the line is cut, and the row's tooltip still shows it in full.

For a caller who may author metadata (once the session's permissions have loaded), the run is a link to the agent's Runs tab with that run highlighted (`/studio/~all/metadata/agent/<agent>?tab=runs&agentRun=<run>`). The Runs tab is shown only to those callers, so everyone else sees the run id as plain text. If the run is not among the runs loaded, the Runs tab says so.

What widens:
- `@object-ui/types`: `FeedItem` gains the optional `agentRun` (`agentName`, `runId`, `actorLead`, `runText`), set by `activityRowToFeedItem`.
- `@object-ui/react`: new exports `AgentRunLinkContext`, `AgentRunLinkRenderer` and `FeedAgentRun`. The host uses them to link the run, and the record timeline in `@object-ui/plugin-detail` reads them.
- `@object-ui/app-shell`: `AgentRunsPanel` takes `focusRunId`. `AGENT_RUN_FOCUS_PARAM` (`agentRun`) joins the reserved URL params.

No metadata changed. Nothing to migrate.
