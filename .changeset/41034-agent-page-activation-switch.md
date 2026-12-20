---
'@object-ui/app-shell': patch
'@object-ui/i18n': patch
---

feat(studio): an administrator switches a customer agent on and off from its page

Clause-②: yes (widening)
Metadata-protocol: none

A customer agent's page in Studio now carries an Agent switch on its Overview for a person who holds `manage_metadata`. It shows whether the agent is switched on in this deployment, read from the activation ledger (`sys_metadata_activation`: only this agent's own rows of type `agent` are read, filtered by name on the server, so a ledger of any size answers), and writes the existing activation door, `POST /api/v1/security/_activation/agent/{name}` with `{ enabled }`. It works the same for an agent that came sealed inside an installed package and for one the customer authored. Switching off asks first and says what stops: every run of the agent is refused until it is switched back on, background runs included; the definition is not changed. Switching on writes at once.

The switch shows the ledger's state, not the definition's own `active` key. The status pill on the agent's persona card reads that same state: once the agent is switched off it says Disabled, as it already did for a definition saying `active: false`; while the ledger is being read, or when it cannot be read, the pill shows the definition's key alone. A refusal from the door (for example two packages holding the same agent name) is shown as the server sent it. A ledger that cannot be read is said in words and offers no switch. The platform agents (`ask`, `build` and their older names) get no switch, nor does a person without `manage_metadata`, nor an agent that is not saved yet. The words are in English and Chinese: thirteen new `engine.agentActivation.*` strings in the `studio` namespace catalogues of `@object-ui/i18n` (`./namespaces/studio`, `en` and `zh`), which that published entry now answers (`studioString`); its exported type, `StudioCatalogue`, is unchanged. That is the widening this change declares; no new export reaches any package entry.
