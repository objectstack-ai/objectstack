---
'@objectstack/spec': minor
'@objectstack/platform-objects': minor
---

feat(spec): an agent may switch on the model provider's web search; a run counts its searches and names the refusal when the environment cannot search

Clause-②: yes (widening)
Metadata-protocol: added

- `AgentSchema.webSearch` (boolean, default `false`): lets a run of a customer agent search the web through the model provider's own search tool. **Nothing reads it yet:** until the hosted runtime that reads it ships, a run neither searches nor is refused, and `os validate` / `os lint` warn when an agent sets it (`liveness-planned-property`). It is read only where cloud runs customer agents; the open edition runs no agent, and the platform agents (`ask`, `build`) never read it. Whether a run can search will be decided at run time by the deployment's AI settings and the provider the model resolves to, so neither the parse nor publish judges it. An agent written before the key parses with it off.
- `AiAgentRunSchema.webSearches` (optional non-negative integer): how many searches the provider ran for the run. A count only: the queries and the results are never recorded (ADR-0164 point 7). Runs recorded before the count carry none.
- `AiAgentRunRefusalReasonSchema` gains `web_search_unavailable` (409 `RESOURCE_CONFLICT`): the definition the run executes sets `webSearch`, and the environment cannot give the run a search. The run is refused before the model is called, rather than run without search. `AiAgentRunSkipReasonSchema` gains the same word for a background run the gate stops.
- The Studio agent form offers `webSearch` in Capabilities, with help text saying it is off by default, that the model writes the queries from what the run reads and the provider runs them as web searches (so that text leaves the model call), that web results enter the run and can change the reply, that it is not in effect until the hosted runtime ships, and that a run the environment does not allow is then refused. The metadata-form translation bundles in `@objectstack/platform-objects` are regenerated, with zh-CN, ja-JP and es-ES translations for the new text; the other locales fall back to English for it.
