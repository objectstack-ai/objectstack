---
'@objectstack/lint': patch
---

feat(lint): two more tool-record advisories, at `os validate` and at publish

Clause-②: no
Metadata-protocol: none

Two warnings join the tool-record binding rule. Neither refuses anything: `os validate`, `os lint` and `os build` print them, and the publish verdict of a record saved in an environment carries them on its successful response.

- `ai-tool-binding-mcp-unnarrowed` now also fires when a record declares `requiresConfirmation: true` on an action that declares `ai.exposed`. The MCP action tools run the action itself, so the record's confirmation does not apply there and a call over MCP runs unconfirmed. It is not reported when the action declares its own `ai.requiresConfirmation: true`, which MCP asks too. The fixed-input warning is unchanged; a record with both gets one warning for each.
- `ai-tool-effect-read-flow-writes` is new: a record declares `effect: 'read'` on a flow that holds an `update_record` or `create_record` node, regions included. A `read` call of a flow of the record's own package runs without asking the person to confirm. Fix: declare `effect: 'write'`, or bind a flow that only reads.

The `os explain` text for `ai-tool-binding-target-unknown` and the AI tools guide now say that a pair's base app reads as unreadable at both doors: when the artifact does not carry it, or when the environment has not installed it.
