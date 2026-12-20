---
'@object-ui/app-shell': patch
'@object-ui/i18n': patch
---

feat(studio): the agent test panel says before a run when web search is unavailable, and which fix applies

Clause-②: no
Metadata-protocol: none

The Test run tab of a customer agent's page now reads the agent's web-search availability (`GET /api/v1/ai/agents/{agent}/web-search`, through `AiAgentWebSearchAvailabilitySchema`) when it opens. When the published agent is set to search the web and this environment cannot give it a web search, the panel says so before anyone presses Run, keeps Run off for a published run, and names the fix for the cause: the Allow web search switch in Setup › AI agents (switched off), try again (the setting could not be read), or a model whose provider offers web search (the provider has none). It also says how to run without it: turn web search off in the Capabilities section of the form and publish, or test the saved draft. A "Check again" button re-reads, and so does coming back to the page.

An agent that does not ask for web search, or one that can have it, sees nothing new. A draft run is never held by this line, since the answer is about the published definition. A read that fails or that the contract does not describe keeps Run on: the run itself is still refused with the worded web-search refusal. The open edition does not serve the read, so nothing changes there. The words are in English and Chinese.
