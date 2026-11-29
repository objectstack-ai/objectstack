---
'@objectstack/mcp': patch
'@objectstack/runtime': patch
---

feat(mcp): `get_current_user` tells an MCP client's model who is signed in

Clause-②: yes (widening)
Metadata-protocol: none

The `/mcp` route lists a new read-only tool, `get_current_user`, for an API key, a session and an OAuth token that grants `data:read`. It answers the caller's own facts: their user id and name, their active organization, and their primary business unit (`sys_user.primary_business_unit_id`) followed by each parent unit up to the top of the tree, each with its `name` and `kind`. Every read runs as the caller through the data API's permissions, row-level security and field masking, so a unit the caller may not read is left out (never named) and `businessUnitNote` says where the chain stops, or that no primary unit is recorded. It takes no argument and answers nothing about any other user. A deployment with no business units answers the user and organization.

Where the tool registers and neither the host nor the operator writes the `initialize` text, that text gains one sentence pointing the model to the tool; the sentence is the same for every caller. The stdio transport does not list the tool. The resolver is `resolveCallerIdentity` in `@objectstack/runtime`'s MCP domain, one function for any door that needs the asker's identity.
