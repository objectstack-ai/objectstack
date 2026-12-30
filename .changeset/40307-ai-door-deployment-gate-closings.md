---
'@objectstack/spec': patch
'@objectstack/mcp': patch
---

fix(spec, mcp): the reason an AI door gives for an action a cloud-managed environment withholds names that action's own alternative

Clause-②: no
Metadata-protocol: none

Who sees it: every member of a cloud-managed environment using an MCP client, or a host's in-product AI tool.

- **Before:** every withheld invitation and membership action was marked, and refused, with one sentence ending "Make this change in the hosting organisation's console instead; a person is added to this environment in Setup → Users". That sent a member who wanted to leave, or to accept an invitation, to a console they cannot act in, and offered an alternative for creating an organization where there is none.
- **Now:** the sentence still opens with the deployment mode and the flag (`cloudManaged`), and closes with the action's own guidance, the same place the environment's own refusal of that door sends the reader: creating, resending or copying an invitation, or creating a local account, points to Setup → Users; admitting an invitation directly says to add the person in the hosting organisation; removing a member or changing a role points to the hosting organisation's console; leaving the organization or accepting an invitation says to ask the hosting organisation; creating or deleting an organization says it is not done here. The code and status (`409 RESOURCE_CONFLICT`) are unchanged.
- `@objectstack/mcp`: this release also carries, for this package's changelog, the 19.0.0 change its changelog missed: MCP `list_actions` lists the actions a cloud-managed environment withholds, marked `unavailable` with `RESOURCE_CONFLICT`, and with the sentence above on the action's full row, and `run_action` refuses them `409 RESOURCE_CONFLICT` before any confirmation is asked. A self-hosted deployment lists and runs exactly what it did before.
