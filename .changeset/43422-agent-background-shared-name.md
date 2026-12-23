---
'@object-ui/app-shell': patch
'@object-ui/i18n': patch
'@objectstack/spec': patch
---

fix(studio): the Background tab says when its account and switch are shared by two agents of one name

Clause-②: yes (widening)
Metadata-protocol: none

An AI service account and a background switch belong to an agent's name. When two app packages each hold an agent of the same name, both agents use the same account and the same switch, and the Background tab did not say so: binding an account or turning background runs on or off on one agent's page also changed the other agent.

The tab now says it, at the top and before anything is changed: "Another package also has an agent named “…”. Both use the account and the switch on this tab, so a change here applies to both." What the account and the switch do is unchanged. An agent whose name only one package holds shows no notice.

The documentation of the background routes (`GET` and `PUT /api/v1/ai/agents/:agentName/background`) states the same: one account and one switch per name, with no `?package=` and no 409 for a shared name.
