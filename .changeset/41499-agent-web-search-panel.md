---
'@object-ui/app-shell': patch
'@object-ui/i18n': patch
---

feat(studio): an agent's run list shows how many web searches each run ran, and a test run refused for web search says why

Clause-②: no
Metadata-protocol: none

The Runs tab of a customer agent's page has a new "Web searches" column, read from the run record's `webSearches` count. On a phone the same count is on each stacked row. A run recorded before the count existed, or by a producer that does not record one, shows an empty cell rather than 0. The number is written in the display locale.

A test run refused with reason `web_search_unavailable` used to show only "Not run: the request was refused". It now says that the agent is set to search the web and that this environment cannot give the run a web search. It also names the two ways out: the Allow web search switch in Setup › AI agents together with a model whose provider offers web search, or turning web search off in the form's Capabilities section. Every refusal reason the run contract names now has words of its own in the panel, in English and Chinese.
