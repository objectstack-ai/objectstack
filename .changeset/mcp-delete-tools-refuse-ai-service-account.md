---
'@objectstack/mcp': patch
'@objectstack/runtime': patch
'@objectstack/spec': patch
'@object-ui/console': patch
---

fix(mcp)!: the MCP delete tools refuse an AI service account acting on nobody's behalf

Clause-②: yes (narrowing)
Metadata-protocol: none

<!-- adr-0087: not-required (no-migration-prescription) no authorable key, accepted value or stored row changes; what narrows is the answer the MCP delete_record and delete_records tools give an AI service account acting for itself, a runtime call with no rewritten form -->

**BREAKING** accept-set narrowing of the MCP `delete_record` and `delete_records` tools, for an AI service account acting for itself only. No switch restores the old behaviour.

ADR-0151 D3 rule 3 (an AI service account never confirms for itself) now holds at both MCP delete tools, on the HTTP and the stdio transport. A call from an AI service account acting for no person (`principalKind: 'agent'`, no `onBehalfOf`) is refused whatever it sends, `confirm: true` included: `428 ACTION_CONFIRMATION_REQUIRED` with `details.reason: 'service_account'`, the refusal `run_action` gives such an account, and nothing is read or deleted. `delete_records` answers it with no `preview`. Both tools' descriptions and the served `SKILL.md` (and the Console's download of it) say so.

Unchanged: a person, and an agent acting for a person, keep the `confirm: true` gate as before; REST `DELETE /api/v1/data/...` is outside it, for the account too.

For a bridge implementer: `McpDataBridge` gains the optional member `callerPrincipal()`, answering the admitted principal's `principalKind` and `onBehalfOf` (`McpCallerPrincipal`, exported). The runtime's HTTP bridge and the stdio bridge supply it. The delete tools fail closed without it: on a bridge that omits it, or answers `undefined`, both refuse every call `501 NOT_IMPLEMENTED` and delete nothing.

Migration, FROM → TO: an unattended job that deleted records over MCP on an AI service account's key → a person deletes them, or an agent acting for that person (an OAuth-connected client) deletes them with `confirm: true`. A custom `McpDataBridge` → add `callerPrincipal()` returning the principal it runs calls as, or its delete tools refuse.
