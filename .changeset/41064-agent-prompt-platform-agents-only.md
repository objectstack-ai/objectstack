---
'@objectstack/mcp': patch
---

fix(mcp): `agent_prompt` serves only the platform's own enabled agents

Clause-②: no — narrows what the MCP agent prompt read serves, per ruling 7652964076; owes one contract-review-tier review before the queue
Metadata-protocol: none

The MCP `agent_prompt` prompt returned the full instructions of any agent it could read by name to anyone connected to the MCP server, a disabled agent included. Customer agents can now be built in a customer's own package, and their instructions are not meant to leave through this door.

`agent_prompt` now serves an agent only when the platform registered it (the record carries the platform's own `_provenance: 'platform'` mark and names no package) and it is not declared `active: false`. Every other agent is not served:

- an agent an administrator builds in a package of their own;
- an agent that arrives sealed in an installed package;
- an environment's own agent record;
- a platform agent declared `active: false`.

A `prompts/get` naming one of these answers `Error: Agent "NAME" is not served here …` and no instructions. The prompt's `agentName` argument names only the agents it serves, and a server whose agents are all of the kinds above does not list `agent_prompt` at all.

Nothing an author writes changes.
