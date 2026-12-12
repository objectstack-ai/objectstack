---
'@objectstack/mcp': patch
---

fix(mcp): `agent_prompt` serves only the platform's own enabled agents

Clause-②: no (narrowing)
Metadata-protocol: none

<!-- adr-0087: not-required (no-migration-prescription) no authorable key, accepted value or public export changes, and no stored row is rewritten; what narrows is the set of agents the MCP agent_prompt read serves and advertises, a read with no rewritten form -->

**BREAKING** accept-set narrowing of the MCP `agent_prompt` prompt: an agent a package or an environment holds, and a platform agent declared `active: false`, are no longer served or advertised. No switch restores the old behaviour.

The MCP `agent_prompt` prompt returned the full instructions of any agent it could read by name to anyone connected to the MCP server, a disabled agent included. Customer agents can now be built in a customer's own package, and their instructions are not meant to leave through this door.

`agent_prompt` now serves an agent only when the platform registered it (the record carries the platform's own `_provenance: 'platform'` mark and names no package) and it is not declared `active: false`. Every other agent is not served:

- an agent an administrator builds in a package of their own;
- an agent that arrives sealed in an installed package;
- an environment's own agent record;
- a platform agent declared `active: false`.

A `prompts/get` naming one of these, when a single holder has the name, gets exactly the answer an unknown agent name gets, `Error: Agent "NAME" not found`, and no instructions, so that caller cannot tell the agent exists. A bare name that two or more packages hold still gets the by-name read's existing conflict refusal (409 `RESOURCE_CONFLICT`) naming the holders; that behaviour is unchanged here. The prompt's `agentName` argument names only the agents it serves, and a server whose agents are all of the kinds above does not list `agent_prompt` at all.

Nothing an author writes changes.
