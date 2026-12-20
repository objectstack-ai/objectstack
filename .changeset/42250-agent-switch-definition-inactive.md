---
'@object-ui/i18n': patch
---

fix(studio): an agent's on/off switch says when the agent's definition is inactive, and the form's Active row says when the switch is off

Clause-②: no
Metadata-protocol: none

Both switches count: an agent whose definition says `active: false` is off whatever the activation ledger says, and an agent switched off in the ledger is off though its definition says `active: true`. The agent page's on/off switch now says so when the definition in the form is set inactive, with the ledger's own state chip unchanged; and when the agent is switched off in the ledger, the form's Active row says so. The `studio` namespace gains `engine.agentActivation.definitionOff` and `engine.agentActivation.ledgerOff` in `en` and `zh`. The agent docs say both switches count. Nothing an author can write changes.
